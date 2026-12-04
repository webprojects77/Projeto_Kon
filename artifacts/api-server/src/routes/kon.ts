import { Router, type IRouter } from "express";
import { ChannelType, PermissionFlagsBits } from "discord.js";
import {
  GetKonGuildChannelsParams,
  GetKonGuildChannelsResponse,
  GetKonGuildConfigParams,
  GetKonGuildConfigResponse,
  GetKonGuildIncidentsParams,
  GetKonGuildIncidentsResponse,
  GetKonGuildOverviewParams,
  GetKonGuildOverviewResponse,
  GetKonSessionResponse,
  GetKonStatusResponse,
  UpdateKonGuildConfigBody,
  UpdateKonGuildConfigParams,
  UpdateKonGuildConfigResponse,
} from "@workspace/api-zod";
import {
  canManageGuild,
  checkSameOrigin,
  completeDiscordLogin,
  createDiscordAuthorizationUrl,
  getDiscordRedirectUri,
  readKonSession,
  logoutKonSession,
} from "../lib/kon-auth";
import {
  countActiveWarnings,
  getKonConfig,
  listKonIncidents,
  saveKonConfig,
} from "../lib/kon-store";
import { getKonBotClient, getKonBotStatus } from "../lib/kon-bot";
import { recordDashboardConfigChange } from "../lib/kon-moderation";

const router: IRouter = Router();

function incidentResponse(row: Awaited<ReturnType<typeof listKonIncidents>>[number], allowExcerpt: boolean) {
  const severity = ["low", "medium", "high", "manual"].includes(row.severity)
    ? row.severity
    : "manual";
  return {
    id: row.id,
    guildId: row.guildId,
    userId: row.userId,
    rule: row.rule,
    action: row.action,
    severity,
    summary: row.summary,
    messageId: row.messageId,
    channelId: row.channelId,
    moderatorId: row.moderatorId,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    contentExcerpt: allowExcerpt ? row.contentExcerpt : null,
  };
}

router.get("/kon/status", (req, res): void => {
  const status = getKonBotStatus();
  const setupMessage = !status.botId
    ? "O Kon ainda não está conectado. Confira o segredo do token do bot."
    : status.botError
      ? "O Discord recusou a conexão do bot. Confira o token e as permissões da aplicação."
      : "Ative Message Content Intent no Developer Portal para analisar o conteúdo das mensagens.";
  res.json(
    GetKonStatusResponse.parse({
      botOnline: status.botOnline,
      botName: status.botName,
      botId: status.botId,
      inviteUrl: status.inviteUrl,
      oauthRedirectUri: getDiscordRedirectUri(req),
      messageContentIntentRequired: true,
      setupMessage,
    }),
  );
});

router.get("/kon/auth/discord", (req, res): void => {
  const authorizationUrl = createDiscordAuthorizationUrl(req, res);
  if (!authorizationUrl) {
    res.redirect(302, "/?login=bot-offline");
    return;
  }
  res.redirect(302, authorizationUrl);
});

router.get("/kon/auth/discord/callback", async (req, res): Promise<void> => {
  await completeDiscordLogin(req, res);
});

router.get("/kon/auth/session", async (req, res): Promise<void> => {
  const session = await readKonSession(req);
  const botClient = getKonBotClient();
  res.json(
    GetKonSessionResponse.parse({
      authenticated: Boolean(session),
      user: session?.user ?? null,
      guilds: (session?.guilds ?? []).map((guild) => ({
        ...guild,
        botInGuild: Boolean(botClient?.guilds.cache.has(guild.id)),
      })),
      loginUrl: "/api/kon/auth/discord",
    }),
  );
});

router.post("/kon/auth/logout", async (req, res): Promise<void> => {
  if (!checkSameOrigin(req, res)) return;
  await logoutKonSession(req, res);
});

router.get("/kon/guilds/:guildId/overview", async (req, res): Promise<void> => {
  const params = GetKonGuildOverviewParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  const session = await canManageGuild(req, res, params.data.guildId);
  if (!session) return;

  const guildId = params.data.guildId;
  const config = await getKonConfig(guildId);
  const rows = await listKonIncidents(guildId, 100);
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const recent = rows.filter((row) => row.createdAt.getTime() >= since);
  const botClient = getKonBotClient();
  const botGuild = botClient?.guilds.cache.get(guildId);
  const sessionGuild = session.guilds.find((guild) => guild.id === guildId);
  const enabledRules = [
    config.links.enabled,
    config.scams.enabled,
    config.wordFilterEnabled,
    config.emojiLimitEnabled,
  ].filter(Boolean).length;

  res.json(
    GetKonGuildOverviewResponse.parse({
      guildId,
      guildName: botGuild?.name ?? sessionGuild?.name ?? "Servidor",
      botOnline: Boolean(botClient?.isReady()),
      botInGuild: Boolean(botGuild),
      incidentsToday: recent.length,
      activeWarnings: await countActiveWarnings(guildId),
      highRiskToday: recent.filter((row) => row.severity === "high").length,
      enabledRuleCount: enabledRules,
      logChannelId: config.logChannelId,
      lastActivityAt: rows[0]?.createdAt.toISOString() ?? null,
      latestIncidents: rows.slice(0, 8).map((row) => incidentResponse(row, config.includeRelevantContentInLogs)),
    }),
  );
});

router.get("/kon/guilds/:guildId/config", async (req, res): Promise<void> => {
  const params = GetKonGuildConfigParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!(await canManageGuild(req, res, params.data.guildId))) return;
  const config = await getKonConfig(params.data.guildId);
  res.json(
    GetKonGuildConfigResponse.parse({
      guildId: params.data.guildId,
      ...config,
    }),
  );
});

router.put("/kon/guilds/:guildId/config", async (req, res): Promise<void> => {
  const params = UpdateKonGuildConfigParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!checkSameOrigin(req, res)) return;
  const session = await canManageGuild(req, res, params.data.guildId);
  if (!session) return;
  const body = UpdateKonGuildConfigBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "As configurações enviadas são inválidas." });
    return;
  }
  if (body.data.logChannelId) {
    const botClient = getKonBotClient();
    const guild = botClient?.guilds.cache.get(params.data.guildId);
    if (guild) {
      const channel = await guild.channels.fetch(body.data.logChannelId).catch(() => null);
      const botMember = guild.members.me;
      const everyoneCanView = channel?.permissionsFor(guild.roles.everyone)
        ?.has(PermissionFlagsBits.ViewChannel);
      const botCanSend =
        channel &&
        botMember &&
        channel.type === ChannelType.GuildText &&
        channel
          .permissionsFor(botMember)
          ?.has([
            PermissionFlagsBits.ViewChannel,
            PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.EmbedLinks,
          ]);
      if (!channel || channel.type !== ChannelType.GuildText || everyoneCanView !== false || !botCanSend) {
        res.status(400).json({
          error: "O canal de logs precisa ser privado para @everyone e permitir que o Kon envie registros.",
        });
        return;
      }
    }
  }
  const next = await saveKonConfig(
    params.data.guildId,
    {
      ...body.data,
      welcome: (await getKonConfig(params.data.guildId)).welcome,
    },
    session.user.id,
  );
  await recordDashboardConfigChange(
    params.data.guildId,
    session.user.id,
    "Configurações de segurança atualizadas pelo painel.",
  );
  res.json(
    UpdateKonGuildConfigResponse.parse({
      guildId: params.data.guildId,
      ...next,
    }),
  );
});

router.get("/kon/guilds/:guildId/channels", async (req, res): Promise<void> => {
  const params = GetKonGuildChannelsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!(await canManageGuild(req, res, params.data.guildId))) return;
  const botClient = getKonBotClient();
  const guild = botClient?.guilds.cache.get(params.data.guildId);
  if (!guild || !botClient?.isReady()) {
    res.json(GetKonGuildChannelsResponse.parse([]));
    return;
  }

  const botMember = guild.members.me;
  const channels = (await guild.channels.fetch()).filter(
    (channel) =>
      channel &&
      channel.type === ChannelType.GuildText &&
      Boolean(botMember && channel.permissionsFor(botMember)?.has(PermissionFlagsBits.ViewChannel)),
  );
  res.json(
    GetKonGuildChannelsResponse.parse(
      channels.map((channel) => ({
        id: channel!.id,
        name: channel!.name,
        canSendLogs: Boolean(
          botMember &&
            channel!
              .permissionsFor(botMember)
              ?.has([
                PermissionFlagsBits.ViewChannel,
                PermissionFlagsBits.SendMessages,
                PermissionFlagsBits.EmbedLinks,
              ]),
        ),
        isPrivate:
          channel!.permissionsFor(guild.roles.everyone)?.has(PermissionFlagsBits.ViewChannel) ===
          false,
      })),
    ),
  );
});

router.get("/kon/guilds/:guildId/incidents", async (req, res): Promise<void> => {
  const params = GetKonGuildIncidentsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!(await canManageGuild(req, res, params.data.guildId))) return;
  const config = await getKonConfig(params.data.guildId);
  const rows = await listKonIncidents(params.data.guildId, 100);
  res.json(
    GetKonGuildIncidentsResponse.parse(
      rows.map((row) => incidentResponse(row, config.includeRelevantContentInLogs)),
    ),
  );
});

export default router;
