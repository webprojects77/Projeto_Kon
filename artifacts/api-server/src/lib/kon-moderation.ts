import {
  EmbedBuilder,
  type Guild,
  type GuildMember,
  type Message,
} from "discord.js";
import {
  countRecentScamIncidents,
  countWarningsForRule,
  createKonAuditEvent,
  createKonIncident,
  getKonConfig,
} from "./kon-store";
import { getKonBotClient } from "./kon-bot";
import { logger } from "./logger";

type RiskLevel = "low" | "medium" | "high";
type ScamAssessment = { level: RiskLevel; reasons: string[] };

const commonTlds = new Set(
  [
    "com", "org", "net", "edu", "gov", "mil", "int", "io", "gg", "co", "br",
    "uk", "de", "fr", "jp", "ca", "au", "us", "me", "tv", "app", "dev",
    "xyz", "info", "biz", "site", "online", "store", "shop", "cloud", "tech",
    "live", "link", "top", "vip", "icu", "click", "pro", "social", "fun",
    "work", "world", "page", "website", "space", "club", "email", "games",
    "ly", "to", "is", "cc", "sh", "fm", "in", "ws", "la", "so", "at", "bio",
  ],
);

const lookalikes: Record<string, string> = {
  а: "a",
  е: "e",
  і: "i",
  о: "o",
  р: "p",
  с: "c",
  х: "x",
  у: "y",
  ѕ: "s",
};

function normalizeLinkText(content: string): string {
  return content
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u200B-\u200F\uFEFF]/g, "")
    .replace(/[аерсхуіѕ]/g, (char) => lookalikes[char] ?? char)
    .replace(/\bhxxps?/g, "https")
    .replace(/\bhttps?\s*:\s*\/\s*\/?/g, (match) =>
      match.replace(/\s+/g, "").replace(/\/?$/, "//"),
    )
    .replace(/\b(?:\[|\(|\{)\s*dot\s*(?:\]|\)|\})/g, ".")
    .replace(/\s+(?:dot|ponto)\s+/g, ".")
    .replace(/\s*(?:\[|\(|\{)\s*at\s*(?:\]|\)|\})\s*/g, "@")
    .replace(/\s+at\s+/g, "@")
    .replace(/\s*\.\s*/g, ".")
    .replace(/\s*:\s*/g, ":")
    .replace(/\s*\/\s*/g, "/")
    .replace(/\b(?:[a-z]\s+){1,}[a-z]\b/g, (match) => match.replace(/\s+/g, ""));
}

function extractLinks(normalized: string): { hosts: string[]; found: boolean } {
  const candidates = normalized.match(
    /(?:https?:\/\/|www\.)[^\s<>()]+|(?:[a-z0-9-]+\.)+[a-z]{2,24}(?:\/[^\s<>()]*)?/g,
  ) ?? [];
  const hosts = new Set<string>();
  let found = /discord(?:app)?\.com\/invite|discord\.gg\/|discordgg\s*\//i.test(
    normalized,
  );

  for (const candidate of candidates) {
    const cleaned = candidate.replace(/[.,!?;:]+$/, "");
    const url = cleaned.startsWith("http")
      ? cleaned
      : `https://${cleaned.replace(/^www\./, "")}`;
    try {
      const parsed = new URL(url);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      const tld = host.split(".").at(-1) ?? "";
      if (!host.includes(".") || !commonTlds.has(tld)) continue;
      hosts.add(host);
      found = true;
    } catch {
      // Invalid URL-like fragments are ignored rather than treated as links.
    }
  }

  const compact = normalized.replace(/\s+/g, "");
  if (
    !found &&
    /\b(?:https?:\/\/|www\.)/.test(compact) &&
    /[a-z0-9-]+\.[a-z]{2,24}/.test(compact)
  ) {
    found = true;
  }
  if (/discord(?:app)?\.com\/invite|discord\.gg\/|discordgg\//i.test(compact)) {
    found = true;
    hosts.add("discord.gg");
  }
  return { hosts: [...hosts], found };
}

function isTrustedHost(host: string, trustedDomains: string[]): boolean {
  return trustedDomains.some((domain) => {
    const normalized = domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/^www\./, "").replace(/\/.*$/, "");
    return normalized.length > 0 && (host === normalized || host.endsWith(`.${normalized}`));
  });
}

function levenshteinDistance(a: string, b: string): number {
  const row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    let previous = row[0];
    row[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const old = row[j];
      row[j] = Math.min(
        row[j] + 1,
        row[j - 1] + 1,
        previous + (a[i - 1] === b[j - 1] ? 0 : 1),
      );
      previous = old;
    }
  }
  return row[b.length];
}

function looksLikeBrandImpersonation(host: string, trustedDomains: string[]): boolean {
  const trusted = new Set(trustedDomains.map((domain) => domain.toLowerCase().replace(/^www\./, "")));
  const brands = ["discord", "steam", "roblox", "google", "twitch", "youtube", "instagram", "tiktok", "openai"];
  const labels = host.split(".");
  const registrable = labels.length > 1 ? labels.slice(-2).join(".") : host;
  if (trusted.has(host) || trusted.has(registrable)) return false;
  return brands.some((brand) =>
    labels.some((label) => label.includes(brand) && label !== brand) ||
    labels.some((label) => label !== brand && levenshteinDistance(label, brand) <= 1),
  );
}

async function assessScam(
  message: Message,
  hosts: string[],
  trustedDomains: string[],
): Promise<ScamAssessment> {
  const text = message.content.normalize("NFKC").toLowerCase();
  const reasons: string[] = [];
  let score = 0;
  if (hosts.length > 0) {
    score += 1;
    reasons.push("link externo");
  }
  if (/\b(pix|dinheiro|recompensa|pr[eê]mio|ganhe|gr[aá]tis|nitro|crypto|cripto|airdrop|dobrar)\b/i.test(text)) {
    score += 2;
    reasons.push("promessa de dinheiro ou recompensa");
  }
  if (/\b(clique|acesse|resgate|conecte|verifique|confirme|claim|redeem|connect|verify|claim now)\b/i.test(text)) {
    score += 1;
    reasons.push("pedido para acessar ou resgatar");
  }
  if (/\b(agora|urgente|última chance|ultimas? horas|expira hoje|somente hoje|imediatamente|urgent|limited time)\b/i.test(text)) {
    score += 1;
    reasons.push("urgência incomum");
  }
  if (hosts.some((host) => looksLikeBrandImpersonation(host, trustedDomains))) {
    score += 2;
    reasons.push("domínio parecido com serviço conhecido");
  }

  const previousPromos =
    hosts.length > 0
      ? await countRecentScamIncidents(message.guildId!, message.author.id)
      : 0;
  if (previousPromos > 0 && hosts.length > 0) {
    score += 2;
    reasons.push("promoção repetida recentemente");
  }

  return {
    level: score >= 4 ? "high" : score >= 2 ? "medium" : "low",
    reasons,
  };
}

function messageEmojiCount(content: string): number {
  const discordEmojis = content.match(/<a?:[a-zA-Z0-9_]{2,32}:\d{15,25}>/g) ?? [];
  const withoutDiscord = content.replace(/<a?:[a-zA-Z0-9_]{2,32}:\d{15,25}>/g, "");
  const unicodeEmoji = withoutDiscord.match(
    /\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F|\uFE0E)?(?:\p{Emoji_Modifier})?)*/gu,
  ) ?? [];
  const flags = withoutDiscord.match(/\p{Regional_Indicator}{2}/gu) ?? [];
  return discordEmojis.length + unicodeEmoji.length + flags.length;
}

function contentExcerpt(content: string, allowed: boolean): string | null {
  if (!allowed) return null;
  const text = content.trim();
  return text.length > 300 ? `${text.slice(0, 297)}...` : text || null;
}

function warningExpiry(days: number): Date {
  return new Date(Date.now() + days * 24 * 60 * 60 * 1000);
}

async function sendModLog(
  guild: Guild,
  config: Awaited<ReturnType<typeof getKonConfig>>,
  incident: {
    userId: string;
    rule: string;
    action: string;
    severity: RiskLevel | "manual";
    summary: string;
    createdAt: Date;
    contentExcerpt?: string | null;
  },
): Promise<void> {
  if (!config.logChannelId) return;
  try {
    const channel = await guild.channels.fetch(config.logChannelId);
    if (!channel?.isTextBased() || !("send" in channel)) {
      logger.warn({ guildId: guild.id, channelId: config.logChannelId }, "Kon log channel is unavailable");
      return;
    }
    const embed = new EmbedBuilder()
      .setTitle("Registro de moderação — Kon")
      .setColor(incident.severity === "high" ? 0xe74c3c : 0x5865f2)
      .addFields(
        { name: "Membro", value: `<@${incident.userId}> (\`${incident.userId}\`)`, inline: true },
        { name: "Regra", value: incident.rule, inline: true },
        { name: "Ação", value: incident.action, inline: true },
        { name: "Resumo", value: incident.summary.slice(0, 900) },
      )
      .setTimestamp(incident.createdAt);
    if (incident.contentExcerpt) {
      embed.addFields({ name: "Trecho configurado para log", value: incident.contentExcerpt.slice(0, 500) });
    }
    await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  } catch (error) {
    logger.warn({ err: error, guildId: guild.id }, "Kon could not send a moderation log");
  }
}

async function recordIncident(
  guild: Guild,
  member: GuildMember | null,
  details: {
    rule: string;
    action: string;
    severity: RiskLevel | "manual";
    summary: string;
    messageId?: string | null;
    channelId?: string | null;
    moderatorId?: string | null;
    targetId?: string | null;
    isWarning?: boolean;
    excerpt?: string | null;
    expiresAt?: Date | null;
  },
): Promise<number> {
  const config = await getKonConfig(guild.id);
  const createdAt = new Date();
  const id = await createKonIncident({
    guildId: guild.id,
    userId: member?.id ?? details.targetId ?? details.moderatorId ?? "unknown",
    rule: details.rule,
    action: details.action,
    severity: details.severity,
    summary: details.summary.slice(0, 1000),
    messageId: details.messageId ?? null,
    channelId: details.channelId ?? null,
    moderatorId: details.moderatorId ?? null,
    isWarning: details.isWarning ?? false,
    clearedAt: null,
    expiresAt: details.expiresAt ?? null,
    contentExcerpt: details.excerpt ?? null,
  });
  await createKonAuditEvent({
    guildId: guild.id,
    actorId: details.moderatorId ?? "kon",
    targetId: member?.id ?? details.targetId ?? null,
    feature: details.rule === "config" ? "settings" : `moderation.${details.rule}`,
    action: details.action,
    summary: details.summary,
  }).catch((error: unknown) => {
    logger.error(
      { err: error, guildId: guild.id, incidentId: id },
      "Kon audit event could not be stored",
    );
  });
  await sendModLog(guild, config, {
    userId: member?.id ?? details.targetId ?? details.moderatorId ?? "unknown",
    rule: details.rule,
    action: details.action,
    severity: details.severity,
    summary: details.summary,
    createdAt,
    contentExcerpt: details.excerpt,
  });
  return id;
}

export async function recordManualAction(
  guild: Guild,
  targetId: string,
  rule: string,
  action: string,
  summary: string,
  moderatorId: string,
  isWarning = false,
): Promise<number> {
  const config = await getKonConfig(guild.id);
  return recordIncident(guild, null, {
    targetId,
    rule,
    action,
    severity: "manual",
    summary,
    moderatorId,
    isWarning,
    expiresAt: isWarning
      ? warningExpiry(config.progression.warningExpirationDays)
      : null,
  });
}

export async function recordDashboardConfigChange(
  guildId: string,
  userId: string,
  summary: string,
): Promise<void> {
  const guild = getKonBotClient()?.guilds.cache.get(guildId);
  if (guild) {
    await recordIncident(guild, null, {
      targetId: userId,
      rule: "config",
      action: "config_update",
      severity: "manual",
      summary,
      moderatorId: userId,
    });
    return;
  }
  await createKonIncident({
    guildId,
    userId,
    rule: "config",
    action: "config_update",
    severity: "manual",
    summary: summary.slice(0, 1000),
    messageId: null,
    channelId: null,
    moderatorId: userId,
    isWarning: false,
    clearedAt: null,
    expiresAt: null,
    contentExcerpt: null,
  });
  await createKonAuditEvent({
    guildId,
    actorId: userId,
    targetId: userId,
    feature: "settings",
    action: "config_update",
    summary,
  }).catch((error: unknown) => {
    logger.error({ err: error, guildId }, "Kon dashboard audit event could not be stored");
  });
}

async function applyAutomatedViolation(
  message: Message,
  rule: string,
  summary: string,
  severity: RiskLevel | "manual",
  requestedTimeoutMinutes = 0,
): Promise<void> {
  if (!message.guild || !message.member) return;
  const config = await getKonConfig(message.guild.id);
  const previousWarnings = await countWarningsForRule(
    message.guild.id,
    message.author.id,
    rule,
    config.progression.warningExpirationDays,
  );
  const progressiveTimeout =
    config.progression.timeoutMinutes[
      Math.min(previousWarnings, config.progression.timeoutMinutes.length - 1)
    ] ?? 0;
  const timeoutMinutes = Math.max(requestedTimeoutMinutes, progressiveTimeout);

  try {
    await message.delete();
  } catch (error) {
    logger.warn(
      { err: error, guildId: message.guild.id, messageId: message.id, rule },
      "Kon could not remove a violating message",
    );
    await recordIncident(message.guild, message.member, {
      rule,
      action: "remove_failed",
      severity,
      summary: "A mensagem foi sinalizada, mas o bot não conseguiu removê-la. Verifique as permissões do Kon.",
      messageId: message.id,
      channelId: message.channelId,
      excerpt: contentExcerpt(message.content, config.includeRelevantContentInLogs),
    });
    return;
  }

  let action = "delete_warn";
  let isWarning = true;
  if (timeoutMinutes > 0) {
    try {
      await message.member.timeout(
        Math.min(timeoutMinutes, 28 * 24 * 60) * 60 * 1000,
        `Kon: ${rule} — ${summary}`.slice(0, 500),
      );
      action = `delete_timeout_${timeoutMinutes}m`;
    } catch (error) {
      logger.warn(
        { err: error, guildId: message.guild.id, userId: message.author.id, rule },
        "Kon could not apply a timeout",
      );
      action = "delete_warn_timeout_failed";
    }
  }
  await recordIncident(message.guild, message.member, {
    rule,
    action,
    severity,
    summary,
    messageId: message.id,
    channelId: message.channelId,
    isWarning,
    expiresAt: warningExpiry(config.progression.warningExpirationDays),
    excerpt: contentExcerpt(message.content, config.includeRelevantContentInLogs),
  });
}

async function handleScamRisk(
  message: Message,
  assessment: ScamAssessment,
): Promise<boolean> {
  if (!message.guild || !message.member) return false;
  const config = await getKonConfig(message.guild.id);
  const reasons = assessment.reasons.join(", ") || "padrão atípico";
  if (assessment.level === "low") {
    if (config.scams.lowRiskAction === "log") {
      await recordIncident(message.guild, message.member, {
        rule: "scam",
        action: "monitor",
        severity: "low",
        summary: `Mensagem de baixo risco observada (${reasons}). Nenhuma punição aplicada.`,
        messageId: message.id,
        channelId: message.channelId,
        excerpt: contentExcerpt(message.content, config.includeRelevantContentInLogs),
      });
    }
    return false;
  }

  const action =
    assessment.level === "high"
      ? config.scams.highRiskAction
      : config.scams.mediumRiskAction;
  if (action === "monitor") {
    return false;
  }
  const timeoutMinutes =
    action === "delete_timeout"
      ? assessment.level === "high"
        ? config.scams.highTimeoutMinutes
        : config.scams.mediumTimeoutMinutes
      : 0;
  await applyAutomatedViolation(
    message,
    "scam",
    `Padrões suspeitos detectados (${reasons}). Isso não confirma comprometimento da conta.`,
    assessment.level,
    timeoutMinutes,
  );
  return true;
}

function hasAllowedLinkRole(message: Message, roleIds: string[]): boolean {
  return Boolean(
    message.member &&
      roleIds.some((roleId) => message.member?.roles.cache.has(roleId)),
  );
}

export async function inspectKonMessage(message: Message): Promise<void> {
  if (!message.guild || message.author.bot || !message.content) return;
  const config = await getKonConfig(message.guild.id);
  if (
    !config.enabled ||
    config.exemptChannelIds.includes(message.channelId)
  ) {
    return;
  }

  const normalized = normalizeLinkText(message.content);
  const links = extractLinks(normalized);
  const isPermittedLinkRole = hasAllowedLinkRole(
    message,
    config.links.authorizedRoleIds,
  );
  const scam = config.scams.enabled
    ? await assessScam(message, links.hosts, config.links.trustedDomains)
    : null;

  if (scam && (await handleScamRisk(message, scam))) return;

  if (config.links.enabled && links.found && !isPermittedLinkRole) {
    const trustedOnly = links.hosts.length > 0 && links.hosts.every((host) =>
      isTrustedHost(host, config.links.trustedDomains),
    );
    await applyAutomatedViolation(
      message,
      "link",
      trustedOnly
        ? "Link removido: domínios de confiança ajudam na classificação, mas não autorizam membros comuns a enviar links."
        : "Link, convite ou URL disfarçada não autorizado.",
      "medium",
    );
    return;
  }

  if (config.wordFilterEnabled && config.blockedWords.length > 0) {
    const normalizedWords = message.content
      .normalize("NFKD")
      .toLowerCase()
      .replace(/\p{Diacritic}/gu, "")
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim()
      .split(/\s+/);
    const matches = config.blockedWords.some((term) => {
      const normalizedTerm = term
        .normalize("NFKD")
        .toLowerCase()
        .replace(/\p{Diacritic}/gu, "")
        .replace(/[^\p{L}\p{N}]+/gu, " ")
        .trim()
        .split(/\s+/)
        .filter(Boolean);
      if (normalizedTerm.length === 0) return false;
      return normalizedWords.some((_, index) =>
        normalizedTerm.every((word, offset) => normalizedWords[index + offset] === word),
      );
    });
    if (matches) {
      await applyAutomatedViolation(
        message,
        "word",
        "Termo ou expressão da lista configurada detectado.",
        "medium",
      );
      return;
    }
  }

  if (
    config.emojiLimitEnabled &&
    messageEmojiCount(message.content) > config.maxEmojis
  ) {
    await applyAutomatedViolation(
      message,
      "emoji",
      `Limite de emojis excedido (máximo configurado: ${config.maxEmojis}).`,
      "low",
    );
  }
}

export async function recordRemovalFailure(
  guild: Guild,
  channelId: string,
  userId: string,
  summary: string,
): Promise<void> {
  await recordIncident(guild, null, {
    rule: "bot_failure",
    action: "failure",
    severity: "manual",
    summary,
    channelId,
    moderatorId: userId,
  });
}
