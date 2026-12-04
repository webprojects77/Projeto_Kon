import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Request, Response } from "express";
import { db, konWebSessionsTable } from "@workspace/db";
import { logger } from "./logger";
import { getKonBotClient } from "./kon-bot";
import { canUseKonFeature } from "./kon-permissions";
import { getKonConfig } from "./kon-store";
import { getKonBotServiceStatus } from "./kon-store";

const SESSION_COOKIE = "kon_session";
const STATE_COOKIE = "kon_oauth_state";
const SESSION_TTL_SECONDS = 30 * 60;
const STATE_TTL_SECONDS = 10 * 60;

export type KonDashboardGuild = {
  id: string;
  name: string;
  iconUrl: string | null;
  owner: boolean;
  canManage: boolean;
};

export type KonDashboardSession = {
  user: { id: string; username: string; avatarUrl: string | null };
  guilds: KonDashboardGuild[];
  exp: number;
};

function secret(): string {
  const value = process.env.SESSION_SECRET;
  if (!value) throw new Error("SESSION_SECRET is not configured");
  return value;
}

function sign(value: string): string {
  return createHmac("sha256", secret()).update(value).digest("base64url");
}

function cookieValue(req: Request, name: string): string | null {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(";")) {
    const [key, ...valueParts] = part.trim().split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(valueParts.join("="));
    } catch {
      return null;
    }
  }
  return null;
}

function secureCookie(req: Request, name: string, value: string, maxAge: number): string {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const secure =
    req.secure ||
    forwardedProto === "https" ||
    (Array.isArray(forwardedProto) && forwardedProto.includes("https"));
  return `${name}=${encodeURIComponent(value)}; Path=/api/kon; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure ? "; Secure" : ""}`;
}

function clearCookie(req: Request, name: string): string {
  return secureCookie(req, name, "", 0);
}

export function getPublicOrigin(req: Request): string | null {
  const host = req.get("host")?.toLowerCase();

  const allowedHosts = new Set<string>();
  const devDomain = process.env.REPLIT_DEV_DOMAIN?.toLowerCase();
  if (devDomain) allowedHosts.add(devDomain);
  for (const domain of (process.env.REPLIT_DOMAINS ?? "").split(",")) {
    const trimmed = domain.trim().toLowerCase();
    if (trimmed) allowedHosts.add(trimmed);
  }
  if (process.env.NODE_ENV !== "production") {
    allowedHosts.add("localhost:5000");
    allowedHosts.add("127.0.0.1:5000");
  }
  if (!host) return null;
  if (!allowedHosts.has(host)) {
    if (host.startsWith("localhost:") || host.startsWith("127.0.0.1:")) {
      return process.env.NODE_ENV === "production" ? null : `http://${host}`;
    }
    const configuredHost = devDomain ?? [...allowedHosts].find((item) => !item.includes(":"));
    if (!configuredHost) return null;
    return `https://${configuredHost}`;
  }
  return host.startsWith("localhost:") || host.startsWith("127.0.0.1:")
    ? `http://${host}`
    : `https://${host}`;
}

export function getDiscordRedirectUri(req: Request): string | null {
  const origin = getPublicOrigin(req);
  return origin ? `${origin}/api/kon/auth/discord/callback` : null;
}

export async function createDiscordAuthorizationUrl(
  req: Request,
  res: Response,
): Promise<string | null> {
  const clientId =
    getKonBotClient()?.user?.id ?? (await getKonBotServiceStatus())?.botId;
  const redirectUri = getDiscordRedirectUri(req);
  if (!clientId || !redirectUri) return null;

  const state = randomBytes(24).toString("base64url");
  res.setHeader(
    "Set-Cookie",
    secureCookie(req, STATE_COOKIE, state, STATE_TTL_SECONDS),
  );
  const params = new URLSearchParams({
    client_id: clientId,
    response_type: "code",
    redirect_uri: redirectUri,
    scope: "identify guilds",
    state,
  });
  return `https://discord.com/oauth2/authorize?${params.toString()}`;
}

export async function readKonSession(
  req: Request,
): Promise<KonDashboardSession | null> {
  const value = cookieValue(req, SESSION_COOKIE);
  if (!value) return null;
  const [sessionId, signature] = value.split(".");
  if (!sessionId || !signature) return null;
  const expected = sign(sessionId);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }
  const [stored] = await db
    .select()
    .from(konWebSessionsTable)
    .where(eq(konWebSessionsTable.sessionId, sessionId))
    .limit(1);
  if (!stored || stored.expiresAt.getTime() <= Date.now()) return null;
  return {
    user: {
      id: stored.userId,
      username: stored.username,
      avatarUrl: stored.avatarUrl,
    },
    guilds: stored.guilds,
    exp: Math.floor(stored.expiresAt.getTime() / 1000),
  };
}

export async function canManageGuild(
  req: Request,
  res: Response,
  guildId: string,
): Promise<KonDashboardSession | null> {
  const session = await readKonSession(req);
  if (!session) {
    res.status(401).json({ error: "Entre com sua conta Discord para continuar." });
    return null;
  }
  if (!session.guilds.some((guild) => guild.id === guildId && guild.canManage)) {
    res.status(403).json({ error: "Você não tem permissão para administrar este servidor." });
    return null;
  }
  return session;
}

export async function canAccessGuildFeature(
  req: Request,
  res: Response,
  guildId: string,
  feature: string,
): Promise<KonDashboardSession | null> {
  const session = await readKonSession(req);
  if (!session) {
    res.status(401).json({ error: "Entre com sua conta Discord para continuar." });
    return null;
  }
  const access = session.guilds.find((guild) => guild.id === guildId);
  if (!access) {
    res.status(403).json({ error: "Você não pertence a este servidor." });
    return null;
  }
  if (access.canManage) return session;

  const guild = getKonBotClient()?.guilds.cache.get(guildId);
  if (!guild) {
    res.status(403).json({ error: "O Kon precisa estar no servidor para verificar seus cargos." });
    return null;
  }
  const member = await guild.members.fetch(session.user.id).catch(() => null);
  const config = await getKonConfig(guildId);
  if (!member || !canUseKonFeature(member, config, feature)) {
    res.status(403).json({ error: "Seu usuário ou cargo não tem acesso a esta funcionalidade." });
    return null;
  }
  return session;
}

export function checkSameOrigin(req: Request, res: Response): boolean {
  const origin = req.get("origin");
  const expectedOrigin = getPublicOrigin(req);
  if (!origin || !expectedOrigin || origin !== expectedOrigin) {
    res.status(403).json({ error: "Origem da solicitação não autorizada." });
    return false;
  }
  return true;
}

async function setSessionCookie(
  req: Request,
  res: Response,
  session: KonDashboardSession,
): Promise<void> {
  const sessionId = randomBytes(32).toString("base64url");
  const expiresAt = new Date(session.exp * 1000);
  await db.insert(konWebSessionsTable).values({
    sessionId,
    userId: session.user.id,
    username: session.user.username,
    avatarUrl: session.user.avatarUrl,
    guilds: session.guilds,
    expiresAt,
  });
  res.append(
    "Set-Cookie",
    secureCookie(req, SESSION_COOKIE, `${sessionId}.${sign(sessionId)}`, SESSION_TTL_SECONDS),
  );
}

function clearStateCookie(req: Request, res: Response): void {
  res.append("Set-Cookie", clearCookie(req, STATE_COOKIE));
}

export async function completeDiscordLogin(
  req: Request,
  res: Response,
): Promise<void> {
  const clearState = () => clearStateCookie(req, res);
  const code = typeof req.query.code === "string" ? req.query.code : null;
  const state = typeof req.query.state === "string" ? req.query.state : null;
  const savedState = cookieValue(req, STATE_COOKIE);
  const botId =
    getKonBotClient()?.user?.id ?? (await getKonBotServiceStatus())?.botId;
  const redirectUri = getDiscordRedirectUri(req);

  if (!code || !state || !savedState || state !== savedState || !botId || !redirectUri) {
    clearState();
    res.redirect(302, "/?login=failed");
    return;
  }

  try {
    const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: botId,
        client_secret: process.env.DISCORD_CLIENT_SECRET ?? "",
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenResponse.ok) throw new Error("OAuth token exchange failed");
    const tokenData = (await tokenResponse.json()) as {
      access_token?: string;
      token_type?: string;
    };
    if (!tokenData.access_token) throw new Error("Discord returned no access token");

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
    };
    const [userResponse, guildsResponse] = await Promise.all([
      fetch("https://discord.com/api/v10/users/@me", { headers }),
      fetch("https://discord.com/api/v10/users/@me/guilds?limit=200", { headers }),
    ]);
    if (!userResponse.ok || !guildsResponse.ok) {
      throw new Error("Discord account details could not be loaded");
    }

    const user = (await userResponse.json()) as {
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    };
    const guilds = (await guildsResponse.json()) as Array<{
      id: string;
      name: string;
      icon?: string | null;
      owner?: boolean;
      permissions?: string;
    }>;
    const sessionGuilds: KonDashboardGuild[] = guilds
      .map((guild) => {
        const permissions = BigInt(guild.permissions ?? "0");
        return {
          id: guild.id,
          name: guild.name,
          iconUrl: guild.icon
            ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`
            : null,
          owner: guild.owner === true,
          canManage: guild.owner === true || (permissions & 40n) !== 0n,
        };
      });

    await setSessionCookie(req, res, {
      user: {
        id: user.id,
        username: user.global_name || user.username,
        avatarUrl: user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
          : null,
      },
      guilds: sessionGuilds,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    });
    clearState();
    res.redirect(302, "/?login=success");
  } catch (error) {
    logger.warn({ err: error }, "Discord dashboard login failed");
    clearState();
    res.redirect(302, "/?login=failed");
  }
}

export async function logoutKonSession(req: Request, res: Response): Promise<void> {
  const value = cookieValue(req, SESSION_COOKIE);
  if (value) {
    const [sessionId, signature] = value.split(".");
    if (sessionId && signature && signature === sign(sessionId)) {
      await db
        .delete(konWebSessionsTable)
        .where(eq(konWebSessionsTable.sessionId, sessionId));
    }
  }
  res.append("Set-Cookie", clearCookie(req, SESSION_COOKIE));
  res.status(204).end();
}

/* removed old stateless session implementation */
/*
  const [payload, signature] = value.split(".");
  if (!payload || !signature) return null;
  const expected = sign(payload);
  const providedBuffer = Buffer.from(signature);
  const expectedBuffer = Buffer.from(expected);
  if (
    providedBuffer.length !== expectedBuffer.length ||
    !timingSafeEqual(providedBuffer, expectedBuffer)
  ) {
    return null;
  }
  try {
    const session = JSON.parse(
      Buffer.from(payload, "base64url").toString("utf8"),
    ) as KonDashboardSession;
    if (!session.exp || session.exp <= Math.floor(Date.now() / 1000)) return null;
    return session;
  } catch {
    return null;
  }
}

export function canManageGuild(
  req: Request,
  res: Response,
  guildId: string,
): KonDashboardSession | null {
  const session = readKonSession(req);
  if (!session) {
    res.status(401).json({ error: "Entre com sua conta Discord para continuar." });
    return null;
  }
  if (!session.guilds.some((guild) => guild.id === guildId && guild.canManage)) {
    res.status(403).json({ error: "Você não tem permissão para administrar este servidor." });
    return null;
  }
  return session;
}

export function checkSameOrigin(req: Request, res: Response): boolean {
  const origin = req.get("origin");
  const expectedOrigin = getPublicOrigin(req);
  if (!origin || !expectedOrigin || origin !== expectedOrigin) {
    res.status(403).json({ error: "Origem da solicitação não autorizada." });
    return false;
  }
  return true;
}

function setSessionCookie(
  req: Request,
  res: Response,
  session: KonDashboardSession,
): void {
  const payload = Buffer.from(JSON.stringify(session)).toString("base64url");
  const value = `${payload}.${sign(payload)}`;
  res.append(
    "Set-Cookie",
    secureCookie(req, SESSION_COOKIE, value, SESSION_TTL_SECONDS),
  );
}

function clearStateCookie(req: Request, res: Response): void {
  res.append("Set-Cookie", clearCookie(req, STATE_COOKIE));
}

export async function completeDiscordLogin(
  req: Request,
  res: Response,
): Promise<void> {
  const clearState = () => clearStateCookie(req, res);
  const code = typeof req.query.code === "string" ? req.query.code : null;
  const state = typeof req.query.state === "string" ? req.query.state : null;
  const savedState = cookieValue(req, STATE_COOKIE);
  const botId = getKonBotClient()?.user?.id;
  const redirectUri = getDiscordRedirectUri(req);

  if (!code || !state || !savedState || state !== savedState || !botId || !redirectUri) {
    clearState();
    res.redirect(302, "/?login=failed");
    return;
  }

  try {
    const tokenResponse = await fetch("https://discord.com/api/v10/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: botId,
        client_secret: process.env.DISCORD_CLIENT_SECRET ?? "",
        grant_type: "authorization_code",
        code,
        redirect_uri: redirectUri,
      }),
    });
    if (!tokenResponse.ok) throw new Error("OAuth token exchange failed");
    const tokenData = (await tokenResponse.json()) as {
      access_token?: string;
      token_type?: string;
    };
    if (!tokenData.access_token) throw new Error("Discord returned no access token");

    const headers = {
      Authorization: `Bearer ${tokenData.access_token}`,
    };
    const [userResponse, guildsResponse] = await Promise.all([
      fetch("https://discord.com/api/v10/users/@me", { headers }),
      fetch("https://discord.com/api/v10/users/@me/guilds?limit=200", { headers }),
    ]);
    if (!userResponse.ok || !guildsResponse.ok) {
      throw new Error("Discord account details could not be loaded");
    }

    const user = (await userResponse.json()) as {
      id: string;
      username: string;
      global_name?: string | null;
      avatar?: string | null;
    };
    const guilds = (await guildsResponse.json()) as Array<{
      id: string;
      name: string;
      icon?: string | null;
      owner?: boolean;
      permissions?: string;
    }>;
    const manageableGuilds: KonDashboardGuild[] = guilds
      .filter((guild) => {
        const permissions = BigInt(guild.permissions ?? "0");
        return guild.owner === true || (permissions & 40n) !== 0n;
      })
      .map((guild) => ({
        id: guild.id,
        name: guild.name,
        iconUrl: guild.icon
          ? `https://cdn.discordapp.com/icons/${guild.id}/${guild.icon}.png?size=128`
          : null,
        owner: guild.owner === true,
        canManage: true,
      }));

    setSessionCookie(req, res, {
      user: {
        id: user.id,
        username: user.global_name || user.username,
        avatarUrl: user.avatar
          ? `https://cdn.discordapp.com/avatars/${user.id}/${user.avatar}.png?size=128`
          : null,
      },
      guilds: manageableGuilds,
      exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
    });
    clearState();
    res.redirect(302, "/?login=success");
  } catch (error) {
    logger.warn({ err: error }, "Discord dashboard login failed");
    clearState();
    res.redirect(302, "/?login=failed");
  }
}

export function logoutKonSession(req: Request, res: Response): void {
  res.append("Set-Cookie", clearCookie(req, SESSION_COOKIE));
  res.status(204).end();
}*/
