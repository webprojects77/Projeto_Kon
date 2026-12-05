import {
  ChannelType,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  PermissionFlagsBits,
  PermissionsBitField,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
  type Message,
  type TextChannel,
} from "discord.js";
import {
  clearMemberWarnings,
  getKonBotServiceStatus,
  getKonConfig,
  listKonIncidents,
  listMemberWarnings,
  saveKonBotServiceStatus,
} from "./kon-store";
import { inspectKonMessage, recordManualAction } from "./kon-moderation";
import { logger } from "./logger";
import {
  handleModerationCommand,
  moderationCommandDefinitions,
  processDueKonActions,
} from "./kon-moderation-commands";

let client: Client | null = null;
let botError = false;
let heartbeatTimer: NodeJS.Timeout | null = null;
let scheduledActionTimer: NodeJS.Timeout | null = null;

const commands = [
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Verificar se o Kon está respondendo")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("help")
    .setDescription("Mostrar os comandos disponíveis do Kon")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("botinfo")
    .setDescription("Mostrar informações sobre o Kon")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("serverinfo")
    .setDescription("Mostrar informações deste servidor")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("userinfo")
    .setDescription("Consultar informações de um membro")
    .addUserOption((option) =>
      option.setName("membro").setDescription("Membro do servidor").setRequired(false),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("avatar")
    .setDescription("Mostrar o avatar de um usuário")
    .addUserOption((option) =>
      option.setName("membro").setDescription("Usuário").setRequired(false),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("uptime")
    .setDescription("Consultar há quanto tempo o Kon está conectado")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("membercount")
    .setDescription("Consultar a quantidade de membros do servidor")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("roleinfo")
    .setDescription("Consultar informações de um cargo")
    .addRoleOption((option) =>
      option.setName("cargo").setDescription("Cargo do servidor").setRequired(true),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("channelinfo")
    .setDescription("Consultar informações de um canal")
    .addChannelOption((option) =>
      option.setName("canal").setDescription("Canal do servidor").setRequired(true),
    )
    .setDefaultMemberPermissions(null),
].map((command) => command.toJSON()).concat(moderationCommandDefinitions);

const botStartedAt = Date.now();

export function getKonBotClient(): Client | null {
  return client;
}

export async function getKonBotStatus(): Promise<{
  botOnline: boolean;
  botName: string | null;
  botId: string | null;
  inviteUrl: string | null;
  botError: boolean;
  guildIds: string[];
}> {
  const user = client?.user;
  let storedStatus = null;
  try {
    storedStatus = await getKonBotServiceStatus();
  } catch (error) {
    logger.warn({ err: error }, "Kon bot status could not be loaded from the database");
  }
  const localReady = Boolean(user && client?.isReady());
  const storedStatusFresh =
    Boolean(storedStatus) && Date.now() - storedStatus!.lastSeenAt.getTime() <= 90_000;
  const botOnline =
    localReady || Boolean(storedStatusFresh && storedStatus?.status === "online");
  const botId = user?.id ?? storedStatus?.botId ?? null;
  const botName = user?.username ?? storedStatus?.botName ?? null;
  const guildIds = localReady
    ? [...(client?.guilds.cache.keys() ?? [])]
    : botOnline && storedStatus
      ? storedStatus.guildIds
      : [];
  const permissions = PermissionsBitField.resolve([
    PermissionFlagsBits.ViewChannel,
    PermissionFlagsBits.SendMessages,
    PermissionFlagsBits.EmbedLinks,
    PermissionFlagsBits.ReadMessageHistory,
    PermissionFlagsBits.ManageMessages,
    PermissionFlagsBits.ModerateMembers,
    PermissionFlagsBits.KickMembers,
    PermissionFlagsBits.BanMembers,
  ]).toString();
  const inviteUrl = botId
    ? `https://discord.com/oauth2/authorize?client_id=${botId}&scope=bot%20applications.commands&permissions=${permissions}`
    : null;
  return {
    botOnline,
    botName,
    botId,
    inviteUrl,
    botError: botError || Boolean(storedStatusFresh && storedStatus?.lastErrorCode),
    guildIds,
  };
}

async function persistBotStatus(
  status: "starting" | "online" | "offline",
  lastErrorCode: string | null = null,
): Promise<void> {
  const ready = Boolean(client?.isReady());
  await saveKonBotServiceStatus({
    status: ready ? status : status === "online" ? "offline" : status,
    botId: client?.user?.id ?? null,
    botName: client?.user?.username ?? null,
    guildIds: ready ? [...(client?.guilds.cache.keys() ?? [])] : [],
    lastErrorCode,
  });
}

async function syncGuildCommands(guildId: string): Promise<void> {
  if (!client) return;
  try {
    const guild = await client.guilds.fetch(guildId);
    await guild.commands.set(commands);
    logger.info(
      { guildId, commandNames: commands.map((command) => command.name) },
      "Kon slash commands registered",
    );
  } catch (error) {
    logger.warn({ err: error, guildId }, "Kon could not register slash commands");
  }
}

async function clearLegacyGlobalCommands(): Promise<void> {
  if (!client?.application) return;
  try {
    const existing = await client.application.commands.fetch();
    if (existing.size > 0) {
      await client.application.commands.set([]);
      logger.info(
        { removedCount: existing.size },
        "Kon legacy global slash commands removed",
      );
    }
  } catch (error) {
    logger.warn({ err: error }, "Kon could not remove legacy global slash commands");
  }
}

function requiredPermission(commandName: string, subcommand: string | null): bigint {
  if (commandName === "config") {
    return subcommand === "ver"
      ? PermissionFlagsBits.ManageMessages
      : PermissionFlagsBits.ManageGuild;
  }
  if (commandName === "ban") return PermissionFlagsBits.BanMembers;
  if (commandName === "kick") return PermissionFlagsBits.KickMembers;
  if (commandName === "mute" || commandName === "unmute") return PermissionFlagsBits.ModerateMembers;
  return PermissionFlagsBits.ManageMessages;
}

async function hasCommandAccess(
  interaction: ChatInputCommandInteraction,
  adminOnly = false,
): Promise<boolean> {
  if (!interaction.guild) return false;
  const config = await getKonConfig(interaction.guild.id);
  const actor = await interaction.guild.members.fetch(interaction.user.id);
  const isAdministrator = actor.permissions.has(PermissionFlagsBits.Administrator);
  if (isAdministrator) return true;

  if (adminOnly) {
    return actor.permissions.has(PermissionFlagsBits.ManageGuild);
  }
  if (
    config.moderatorRoleIds.length > 0 &&
    config.moderatorRoleIds.some((roleId) => actor.roles.cache.has(roleId))
  ) {
    return true;
  }

  const required = requiredPermission(
    interaction.commandName,
    interaction.commandName === "config" ? interaction.options.getSubcommand() : null,
  );
  if (!actor.permissions.has(required)) return false;
  return true;
}

async function getTargetMember(
  interaction: ChatInputCommandInteraction,
  userId: string,
  action: "warn" | "timeout" | "kick" | "ban",
): Promise<GuildMember | null> {
  if (!interaction.guild) return null;
  const target = await interaction.guild.members.fetch(userId).catch(() => null);
  const botMember = interaction.guild.members.me;
  const moderator = await interaction.guild.members.fetch(interaction.user.id);
  if (!target || !botMember) return null;
  if (
    target.id === interaction.guild.ownerId ||
    (action !== "warn" &&
      (target.id === botMember.id ||
        target.roles.highest.comparePositionTo(botMember.roles.highest) >= 0))
  ) {
    return null;
  }
  if (
    !moderator.permissions.has(PermissionFlagsBits.Administrator) &&
    target.roles.highest.comparePositionTo(moderator.roles.highest) >= 0
  ) {
    return null;
  }
  if (action === "timeout" && !target.moderatable) return null;
  if (action === "kick" && !target.kickable) return null;
  if (action === "ban" && !target.bannable) return null;
  return target;
}

async function respond(
  interaction: ChatInputCommandInteraction,
  content: string,
): Promise<void> {
  const safe = content.slice(0, 1900);
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({
      content: safe,
      allowedMentions: { parse: [] },
    });
  } else {
    await interaction.reply({
      content: safe,
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }
}

async function handleConfigCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const subcommand = interaction.options.getSubcommand();
  const config = await getKonConfig(guild.id);
  let changeSummary: string | null = null;

  if (subcommand === "ver") {
    await respond(
      interaction,
      [
        `Proteção: ${config.enabled ? "ativa" : "pausada"}`,
        `Filtro de links: ${config.links.enabled ? "ativo" : "inativo"}`,
        `Análise de golpes: ${config.scams.enabled ? "ativa" : "inativa"}`,
        `Filtro de palavras: ${config.wordFilterEnabled ? "ativo" : "inativo"} (${config.blockedWords.length} termos)`,
        `Limite de emojis: ${config.emojiLimitEnabled ? `${config.maxEmojis} por mensagem` : "inativo"}`,
        `Canal de logs: ${config.logChannelId ? `<#${config.logChannelId}>` : "não configurado"}`,
        `Boas-vindas: ${config.welcome.enabled && config.welcome.channelId ? `ativas em <#${config.welcome.channelId}>` : "inativas"}`,
      ].join("\n"),
    );
    return;
  }

  if (subcommand === "canal-logs") {
    const selectedChannel = interaction.options.getChannel("canal", true);
    const channel = await guild.channels.fetch(selectedChannel.id).catch(() => null);
    if (!channel || channel.type !== ChannelType.GuildText) {
      await respond(interaction, "Escolha um canal de texto deste servidor.");
      return;
    }
    const botMember = guild.members.me;
    const everyoneCanView = channel
      .permissionsFor(guild.roles.everyone)
      ?.has(PermissionFlagsBits.ViewChannel);
    const botCanSend =
      botMember &&
      channel
        .permissionsFor(botMember)
        ?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
        ]);
    if (everyoneCanView !== false || !botCanSend) {
      await respond(interaction, "Escolha um canal privado, oculto de @everyone, no qual o Kon possa ver e enviar mensagens.");
      return;
    }
    config.logChannelId = channel.id;
    changeSummary = `Canal de logs definido para #${channel.name}.`;
  } else if (subcommand === "limite-emojis") {
    config.maxEmojis = interaction.options.getInteger("maximo", true);
    config.emojiLimitEnabled = true;
    changeSummary = `Limite de emojis ativado: ${config.maxEmojis} por mensagem.`;
  } else if (subcommand === "filtro-links") {
    config.links.enabled = interaction.options.getBoolean("ativo", true);
    changeSummary = `Filtro de links ${config.links.enabled ? "ativado" : "desativado"}.`;
  } else if (subcommand === "filtro-golpes") {
    config.scams.enabled = interaction.options.getBoolean("ativo", true);
    changeSummary = `Análise de golpes ${config.scams.enabled ? "ativada" : "desativada"}.`;
  } else if (subcommand === "palavra-adicionar" || subcommand === "palavra-remover") {
    const term = interaction.options.getString("termo", true).trim();
    if (subcommand === "palavra-adicionar") {
      if (!config.blockedWords.some((word) => word.toLowerCase() === term.toLowerCase())) {
        config.blockedWords.push(term);
      }
      config.wordFilterEnabled = true;
      changeSummary = `Termo adicionado à lista: ${term}.`;
    } else {
      config.blockedWords = config.blockedWords.filter(
        (word) => word.toLowerCase() !== term.toLowerCase(),
      );
      changeSummary = `Termo removido da lista: ${term}.`;
    }
  } else if (subcommand.startsWith("cargo-moderador-")) {
    const role = interaction.options.getRole("cargo", true);
    config.moderatorRoleIds = subcommand.endsWith("adicionar")
      ? [...new Set([...config.moderatorRoleIds, role.id])]
      : config.moderatorRoleIds.filter((id) => id !== role.id);
    changeSummary = `Cargo ${role.name} ${subcommand.endsWith("adicionar") ? "autorizado" : "removido"} para moderação pelo Kon.`;
  } else if (subcommand.startsWith("cargo-links-")) {
    const role = interaction.options.getRole("cargo", true);
    config.links.authorizedRoleIds = subcommand.endsWith("adicionar")
      ? [...new Set([...config.links.authorizedRoleIds, role.id])]
      : config.links.authorizedRoleIds.filter((id) => id !== role.id);
    changeSummary = `Cargo ${role.name} ${subcommand.endsWith("adicionar") ? "autorizado" : "removido"} para enviar links.`;
  } else if (subcommand.startsWith("canal-excecao-")) {
    const channel = interaction.options.getChannel("canal", true);
    config.exemptChannelIds = subcommand.endsWith("adicionar")
      ? [...new Set([...config.exemptChannelIds, channel.id])]
      : config.exemptChannelIds.filter((id) => id !== channel.id);
    changeSummary = `Canal #${channel.name} ${subcommand.endsWith("adicionar") ? "adicionado às" : "removido das"} exceções.`;
  }

  if (!changeSummary) {
    await respond(interaction, "Não foi possível aplicar essa alteração.");
    return;
  }
  const { saveKonConfig } = await import("./kon-store");
  await saveKonConfig(guild.id, config, interaction.user.id);
  await recordManualAction(
    guild,
    interaction.user.id,
    "config",
    "config_update",
    changeSummary,
    interaction.user.id,
  );
  await respond(interaction, changeSummary);
}

function getDirectGifUrl(value: string): string | null {
  try {
    const url = new URL(value);
    if (
      url.protocol !== "https:" ||
      !url.hostname ||
      !url.pathname.toLowerCase().endsWith(".gif")
    ) {
      return null;
    }
    return url.toString();
  } catch {
    return null;
  }
}

async function sendWelcomeMessage(
  guild: NonNullable<ChatInputCommandInteraction["guild"]>,
  member: GuildMember,
  welcome: Awaited<ReturnType<typeof getKonConfig>>["welcome"],
): Promise<void> {
  if (!welcome.enabled || !welcome.channelId || !welcome.gifUrl) {
    throw new Error("As boas-vindas ainda não estão configuradas.");
  }

  const channel = await guild.channels.fetch(welcome.channelId).catch(() => null);
  if (!channel || channel.type !== ChannelType.GuildText) {
    throw new Error("O canal configurado para boas-vindas não está disponível.");
  }

  const content = welcome.message
    .replaceAll("{user}", `<@${member.id}>`)
    .replaceAll("{server}", guild.name)
    .replaceAll("{members}", String(guild.memberCount ?? ""))
    .slice(0, 1900);
  const embed = new EmbedBuilder().setImage(welcome.gifUrl);

  await channel.send({
    content,
    embeds: [embed],
    allowedMentions: { parse: [], users: [member.id] },
  });
}

async function handleWelcomeCommand(
  interaction: ChatInputCommandInteraction,
): Promise<void> {
  if (!interaction.guild) return;
  const guild = interaction.guild;
  const subcommand = interaction.options.getSubcommand(false);
  if (!subcommand) {
    await respond(
      interaction,
      "Use /boasvindas configurar para definir o canal, a mensagem e o GIF.",
    );
    return;
  }
  const config = await getKonConfig(guild.id);

  if (subcommand === "configurar") {
    const selectedChannel = interaction.options.getChannel("canal", true);
    const gifUrl = getDirectGifUrl(
      interaction.options.getString("gif_url", true).trim(),
    );
    if (!gifUrl) {
      await respond(
        interaction,
        "O GIF precisa ser um link HTTPS público direto para um arquivo .gif.",
      );
      return;
    }

    const channel = await guild.channels.fetch(selectedChannel.id).catch(() => null);
    const botMember = guild.members.me;
    if (
      !channel ||
      channel.type !== ChannelType.GuildText ||
      !botMember ||
      !channel
        .permissionsFor(botMember)
        ?.has([
          PermissionFlagsBits.ViewChannel,
          PermissionFlagsBits.SendMessages,
          PermissionFlagsBits.EmbedLinks,
        ])
    ) {
      await respond(
        interaction,
        "Escolha um canal de texto em que o Kon possa ver, enviar mensagens e incorporar links.",
      );
      return;
    }

    config.welcome = {
      enabled: true,
      channelId: channel.id,
      message: interaction.options.getString("mensagem", true).trim(),
      gifUrl,
    };
    const { saveKonConfig } = await import("./kon-store");
    await saveKonConfig(guild.id, config, interaction.user.id);
    await recordManualAction(
      guild,
      interaction.user.id,
      "welcome_config",
      "config_update",
      `Boas-vindas ativadas em #${channel.name}; mensagem e GIF configurados.`,
      interaction.user.id,
    );
    await respond(
      interaction,
      `Boas-vindas ativadas em <#${channel.id}>. Use {user}, {server} e {members} na mensagem para personalizá-la. Teste com /boasvindas testar.`,
    );
    return;
  }

  if (subcommand === "desativar") {
    config.welcome.enabled = false;
    const { saveKonConfig } = await import("./kon-store");
    await saveKonConfig(guild.id, config, interaction.user.id);
    await recordManualAction(
      guild,
      interaction.user.id,
      "welcome_config",
      "config_update",
      "Boas-vindas automáticas desativadas.",
      interaction.user.id,
    );
    await respond(interaction, "As boas-vindas automáticas foram desativadas.");
    return;
  }

  if (subcommand === "testar") {
    if (!config.welcome.enabled || !config.welcome.channelId || !config.welcome.gifUrl) {
      await respond(
        interaction,
        "Configure primeiro com /boasvindas configurar, incluindo canal, mensagem e GIF.",
      );
      return;
    }
    const member = await guild.members.fetch(interaction.user.id);
    await sendWelcomeMessage(guild, member, config.welcome);
    await respond(
      interaction,
      `Mensagem de teste enviada em <#${config.welcome.channelId}>.`,
    );
  }
}

function formatUptime(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const days = Math.floor(seconds / 86_400);
  const hours = Math.floor((seconds % 86_400) / 3_600);
  const minutes = Math.floor((seconds % 3_600) / 60);
  const remainingSeconds = seconds % 60;
  return [
    days ? `${days}d` : null,
    hours ? `${hours}h` : null,
    minutes ? `${minutes}m` : null,
    `${remainingSeconds}s`,
  ].filter(Boolean).join(" ");
}

async function handleGeneralCommand(
  interaction: ChatInputCommandInteraction,
): Promise<boolean> {
  const commandName = interaction.commandName;
  if (commandName === "ping") {
    const gatewayPing = client?.ws.ping;
    await respond(
      interaction,
      `Pong! O Kon está online.${typeof gatewayPing === "number" && gatewayPing >= 0 ? ` Latência do Discord: ${gatewayPing} ms.` : ""}`,
    );
    return true;
  }

  if (commandName === "help") {
    await respond(
      interaction,
      [
        "**Comandos gerais do Kon**",
        "/ping — verificar conexão",
        "/help — listar comandos disponíveis",
        "/botinfo — informações do bot",
        "/serverinfo — informações do servidor",
        "/userinfo — informações de um membro",
        "/avatar — avatar de um usuário",
        "/uptime — tempo conectado",
        "/membercount — total de membros",
        "/roleinfo — detalhes de um cargo",
        "/channelinfo — detalhes de um canal",
        "",
        "Os comandos de moderação serão registrados quando cada módulo estiver implementado.",
      ].join("\n"),
    );
    return true;
  }

  if (!["botinfo", "serverinfo", "userinfo", "avatar", "uptime", "membercount", "roleinfo", "channelinfo"].includes(commandName)) {
    return false;
  }

  const guild = interaction.guild;
  if (!guild) {
    await respond(interaction, "Este comando só pode ser usado dentro de um servidor.");
    return true;
  }
  await interaction.deferReply({ ephemeral: true });

  if (commandName === "botinfo") {
    const status = await getKonBotStatus();
    await respond(
      interaction,
      [
        `**${status.botName ?? "Kon"}**`,
        `Estado: ${status.botOnline ? "online" : "offline"}`,
        `Servidores conectados: ${client?.guilds.cache.size ?? 0}`,
        `ID da aplicação: ${status.botId ?? "indisponível"}`,
      ].join("\n"),
    );
    return true;
  }

  if (commandName === "serverinfo") {
    await respond(
      interaction,
      [
        `**${guild.name}**`,
        `ID: ${guild.id}`,
        `Dono: <@${guild.ownerId}>`,
        `Membros: ${guild.memberCount}`,
        `Criado em: ${guild.createdAt.toLocaleDateString("pt-BR")}`,
      ].join("\n"),
    );
    return true;
  }

  if (commandName === "userinfo") {
    const user = interaction.options.getUser("membro") ?? interaction.user;
    const member = await guild.members.fetch(user.id).catch(() => null);
    if (!member) {
      await respond(interaction, `${user.username} não foi encontrado neste servidor.`);
      return true;
    }
    const roles = member.roles.cache
      .filter((role) => role.id !== guild.id)
      .map((role) => role.name)
      .slice(0, 8);
    await respond(
      interaction,
      [
        `**${user.username}**`,
        `ID: ${user.id}`,
        `Conta criada: ${user.createdAt.toLocaleDateString("pt-BR")}`,
        `Entrou no servidor: ${member.joinedAt?.toLocaleDateString("pt-BR") ?? "indisponível"}`,
        `Cargos: ${roles.length ? roles.join(", ") : "nenhum"}`,
      ].join("\n"),
    );
    return true;
  }

  if (commandName === "avatar") {
    const user = interaction.options.getUser("membro") ?? interaction.user;
    await respond(
      interaction,
      `Avatar de ${user.username}: ${user.displayAvatarURL({ size: 1024 })}`,
    );
    return true;
  }

  if (commandName === "uptime") {
    await respond(interaction, `O processo do Kon está ativo há ${formatUptime(process.uptime())}.`);
    return true;
  }

  if (commandName === "membercount") {
    await respond(interaction, `Este servidor tem ${guild.memberCount} membro(s).`);
    return true;
  }

  if (commandName === "roleinfo") {
    const role = interaction.options.getRole("cargo", true);
    await respond(
      interaction,
      [
        `**${role.name}**`,
        `ID: ${role.id}`,
        `Posição: ${role.position}`,
        `Cor: #${role.color.toString(16).padStart(6, "0")}`,
        `Separado na lista: ${role.hoist ? "sim" : "não"}`,
        `Mencionável: ${role.mentionable ? "sim" : "não"}`,
      ].join("\n"),
    );
    return true;
  }

  const channel = interaction.options.getChannel("canal", true);
  await respond(
    interaction,
    [
      `**#${channel.name}**`,
      `ID: ${channel.id}`,
      `Tipo: ${channel.constructor.name.replace(/Channel$/, "")}`,
    ].join("\n"),
  );
  return true;
}

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guild) {
    await respond(interaction, "Este comando só pode ser usado dentro de um servidor.");
    return;
  }
  if (await handleGeneralCommand(interaction)) return;
  if (await handleModerationCommand(interaction, client)) return;
  if (!commands.some((command) => command.name === interaction.commandName)) {
    await interaction.reply({
      content: "Esse comando antigo foi removido ou ainda não está disponível.",
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
    return;
  }
  await interaction.deferReply({ ephemeral: true });
  const isAdminOnly =
    interaction.commandName === "clearwarnings" ||
    interaction.commandName === "boasvindas" ||
    (interaction.commandName === "config" &&
      interaction.options.getSubcommand() !== "ver");
  if (!(await hasCommandAccess(interaction, isAdminOnly))) {
    await respond(interaction, "Você não tem permissão para executar este comando.");
    return;
  }

  const guild = interaction.guild;
  const moderatorId = interaction.user.id;
  if (interaction.commandName === "config") {
    await handleConfigCommand(interaction);
    return;
  }
  if (interaction.commandName === "boasvindas") {
    await handleWelcomeCommand(interaction);
    return;
  }

  if (interaction.commandName === "warn") {
    const user = interaction.options.getUser("membro", true);
    const reason = interaction.options.getString("motivo", true);
    const target = await getTargetMember(interaction, user.id, "warn");
    if (!target) {
      await respond(interaction, "Não é possível advertir esse membro por causa da hierarquia de cargos.");
      return;
    }
    await recordManualAction(
      guild,
      user.id,
      "manual_warn",
      "warn",
      reason,
      moderatorId,
      true,
    );
    await respond(interaction, `Advertência registrada para <@${user.id}>.`);
    return;
  }

  if (interaction.commandName === "warnings") {
    const user = interaction.options.getUser("membro", true);
    const warnings = await listMemberWarnings(guild.id, user.id);
    await respond(
      interaction,
      warnings.length
        ? `Advertências ativas de <@${user.id}>:\n${warnings.slice(0, 12).map((warning, index) => `${index + 1}. ${warning.rule} — ${warning.summary} (${warning.createdAt.toLocaleString("pt-BR")})`).join("\n")}`
        : `Nenhuma advertência ativa para <@${user.id}>.`,
    );
    return;
  }

  if (interaction.commandName === "clearwarnings") {
    const user = interaction.options.getUser("membro", true);
    const reason = interaction.options.getString("motivo", true);
    const cleared = await clearMemberWarnings(guild.id, user.id);
    await recordManualAction(
      guild,
      user.id,
      "clearwarnings",
      "clear_warnings",
      `${cleared} advertência(s) limpa(s). Motivo: ${reason}`,
      moderatorId,
    );
    await respond(interaction, `${cleared} advertência(s) limpa(s) de <@${user.id}>. O registro de auditoria foi mantido.`);
    return;
  }

  if (interaction.commandName === "mute" || interaction.commandName === "unmute") {
    const user = interaction.options.getUser("membro", true);
    const target = await getTargetMember(interaction, user.id, "timeout");
    if (!target) {
      await respond(interaction, "Não consegui aplicar essa ação. Verifique a hierarquia de cargos e as permissões do Kon.");
      return;
    }
    const reason = interaction.options.getString("motivo", true);
    let action: string;
    let summary: string;
    if (interaction.commandName === "mute") {
      const duration = interaction.options.getInteger("duracao", true);
      await target.timeout(duration * 60 * 1000, reason);
      action = `timeout_${duration}m`;
      summary = `Timeout de ${duration} minuto(s). Motivo: ${reason}`;
    } else {
      await target.timeout(null, reason);
      action = "timeout_removed";
      summary = `Timeout removido. Motivo: ${reason}`;
    }
    await recordManualAction(guild, user.id, interaction.commandName, action, summary, moderatorId);
    await respond(interaction, `Ação aplicada a <@${user.id}>.`);
    return;
  }

  if (interaction.commandName === "ban" || interaction.commandName === "kick") {
    const user = interaction.options.getUser("membro", true);
    const reason = interaction.options.getString("motivo", true);
    const target = await getTargetMember(
      interaction,
      user.id,
      interaction.commandName === "ban" ? "ban" : "kick",
    );
    if (!target) {
      await respond(interaction, "Não consegui aplicar essa ação. Verifique a hierarquia de cargos e as permissões do Kon.");
      return;
    }
    if (interaction.commandName === "ban") {
      const days = interaction.options.getInteger("apagar_mensagens") ?? 0;
      await target.ban({ deleteMessageSeconds: days * 24 * 60 * 60, reason });
    } else {
      await target.kick(reason);
    }
    await recordManualAction(guild, user.id, interaction.commandName, interaction.commandName, reason, moderatorId);
    await respond(interaction, `<@${user.id}> foi ${interaction.commandName === "ban" ? "banido" : "expulso"}.`);
    return;
  }

  if (interaction.commandName === "purge") {
    const amount = interaction.options.getInteger("quantidade", true);
    const reason = interaction.options.getString("motivo", true);
    const channel = interaction.channel;
    if (!channel || !("bulkDelete" in channel)) {
      await respond(interaction, "Este canal não permite apagar mensagens em lote.");
      return;
    }
    const deleted = await (channel as TextChannel).bulkDelete(amount, true);
    await recordManualAction(
      guild,
      moderatorId,
      "purge",
      "purge",
      `${deleted.size} mensagem(ns) apagada(s). Motivo: ${reason}`,
      moderatorId,
    );
    await respond(interaction, `${deleted.size} mensagem(ns) apagada(s).`);
    return;
  }

  if (interaction.commandName === "modlogs") {
    const targetId = interaction.options.getUser("membro")?.id;
    const limit = interaction.options.getInteger("quantidade") ?? 10;
    const rows = (await listKonIncidents(guild.id, 50))
      .filter((row) => !targetId || row.userId === targetId)
      .slice(0, limit);
    await respond(
      interaction,
      rows.length
        ? rows.map((row) => `#${row.id} · <@${row.userId}> · ${row.rule}/${row.action} · ${row.summary} · ${row.createdAt.toLocaleString("pt-BR")}`).join("\n")
        : "Nenhum registro encontrado.",
    );
    return;
  }

  await respond(interaction, "O Kon recebeu o comando, mas ainda não tem uma ação configurada para ele.");
}

async function inspectMessageSafely(message: Message): Promise<void> {
  try {
    await inspectKonMessage(message);
  } catch (error) {
    logger.error(
      { err: error, guildId: message.guildId, messageId: message.id },
      "Kon message inspection failed",
    );
  }
}

export function startKonBot(): void {
  const token = process.env.DISCORD_BOT_TOKEN;
  if (!token) {
    logger.warn("DISCORD_BOT_TOKEN is not configured; Kon will stay offline");
    void persistBotStatus("offline", "token_missing").catch((error: unknown) => {
      logger.error({ err: error }, "Kon offline status could not be stored");
    });
    return;
  }

  client = new Client({
    intents: [
      GatewayIntentBits.Guilds,
      GatewayIntentBits.GuildMessages,
      GatewayIntentBits.GuildMembers,
      GatewayIntentBits.MessageContent,
    ],
  });

  client.once(Events.ClientReady, (readyClient) => {
    botError = false;
    logger.info(
      { botId: readyClient.user.id, guildCount: readyClient.guilds.cache.size },
      "Kon bot connected to Discord",
    );
    void (async () => {
      await persistBotStatus("online");
      if (!heartbeatTimer) {
        heartbeatTimer = setInterval(() => {
          void persistBotStatus("online").catch((error: unknown) => {
            logger.error({ err: error }, "Kon bot heartbeat could not be stored");
          });
        }, 30_000);
        heartbeatTimer.unref();
      }
      if (!scheduledActionTimer) {
        void processDueKonActions(readyClient);
        scheduledActionTimer = setInterval(() => {
          void processDueKonActions(readyClient);
        }, 15_000);
        scheduledActionTimer.unref();
      }
      await clearLegacyGlobalCommands();
      await Promise.all(
        [...readyClient.guilds.cache.values()].map((guild) =>
          syncGuildCommands(guild.id),
        ),
      );
    })();
  });

  client.on(Events.ShardDisconnect, () => {
    void persistBotStatus("offline").catch((error: unknown) => {
      logger.error({ err: error }, "Kon disconnected status could not be stored");
    });
  });
  client.on(Events.ShardResume, () => {
    void persistBotStatus("online").catch((error: unknown) => {
      logger.error({ err: error }, "Kon resumed status could not be stored");
    });
  });

  client.on(Events.GuildCreate, (guild) => {
    void syncGuildCommands(guild.id);
  });
  client.on(Events.MessageCreate, (message) => {
    void inspectMessageSafely(message);
  });
  client.on(Events.MessageUpdate, (_oldMessage, newMessage) => {
    void (async () => {
      const message = newMessage.partial ? await newMessage.fetch().catch(() => null) : newMessage;
      if (message) await inspectMessageSafely(message);
    })();
  });
  client.on(Events.GuildMemberAdd, (member) => {
    void (async () => {
      try {
        const config = await getKonConfig(member.guild.id);
        if (!config.welcome.enabled) return;
        await sendWelcomeMessage(member.guild, member, config.welcome);
      } catch (error) {
        logger.error(
          { err: error, guildId: member.guild.id, userId: member.id },
          "Kon welcome message failed",
        );
      }
    })();
  });
  client.on(Events.InteractionCreate, (interaction) => {
    if (!interaction.isChatInputCommand()) return;
    logger.info(
      { guildId: interaction.guildId, command: interaction.commandName },
      "Kon slash interaction received",
    );
    void handleCommand(interaction).catch(async (error) => {
      logger.error(
        { err: error, guildId: interaction.guildId, command: interaction.commandName },
        "Kon slash command failed",
      );
      await respond(interaction, "Não foi possível concluir o comando. Confira as permissões do Kon e tente novamente.").catch(() => undefined);
    });
  });

  void client.login(token).catch((error: unknown) => {
    botError = true;
    logger.error({ err: error }, "Kon could not connect to Discord");
    void persistBotStatus("offline", "gateway_login_failed").catch((statusError: unknown) => {
      logger.error({ err: statusError }, "Kon login failure status could not be stored");
    });
  });
}

export const konSlashCommandNames = commands.map((command) => command.name);
