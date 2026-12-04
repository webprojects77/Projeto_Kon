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
  getKonConfig,
  listKonIncidents,
  listMemberWarnings,
} from "./kon-store";
import { inspectKonMessage, recordManualAction } from "./kon-moderation";
import { logger } from "./logger";

let client: Client | null = null;
let botError = false;

const commands = [
  new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Advertir um membro e registrar o motivo")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("warnings")
    .setDescription("Consultar advertências ativas de um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("clearwarnings")
    .setDescription("Limpar advertências ativas sem apagar o histórico de auditoria")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild),
  new SlashCommandBuilder()
    .setName("mute")
    .setDescription("Aplicar timeout temporário em um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addIntegerOption((option) => option.setName("duracao").setDescription("Duração em minutos, de 1 a 40320").setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("unmute")
    .setDescription("Remover timeout de um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Banir um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .addIntegerOption((option) => option.setName("apagar_mensagens").setDescription("Apagar mensagens dos últimos dias (0 a 7)").setMinValue(0).setMaxValue(7))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("kick")
    .setDescription("Expulsar um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("purge")
    .setDescription("Apagar de 1 a 100 mensagens recentes")
    .addIntegerOption((option) => option.setName("quantidade").setDescription("Quantidade").setMinValue(1).setMaxValue(100).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("modlogs")
    .setDescription("Consultar registros de moderação do servidor")
    .addUserOption((option) => option.setName("membro").setDescription("Filtrar por membro"))
    .addIntegerOption((option) => option.setName("quantidade").setDescription("Até 25 registros").setMinValue(1).setMaxValue(25))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("ping")
    .setDescription("Verificar se o Kon está online")
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("boasvindas")
    .setDescription("Configurar mensagens automáticas para novos membros")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("configurar")
        .setDescription("Definir canal, mensagem e GIF de boas-vindas")
        .addChannelOption((option) =>
          option
            .setName("canal")
            .setDescription("Canal de texto para as boas-vindas")
            .addChannelTypes(ChannelType.GuildText)
            .setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName("mensagem")
            .setDescription("Use {user}, {server} e {members} como marcadores")
            .setMaxLength(1500)
            .setRequired(true),
        )
        .addStringOption((option) =>
          option
            .setName("gif_url")
            .setDescription("Link público HTTPS direto para um arquivo .gif")
            .setMaxLength(500)
            .setRequired(true),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("testar")
        .setDescription("Enviar uma mensagem de teste no canal configurado"),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("desativar")
        .setDescription("Desativar as boas-vindas automáticas"),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("config")
    .setDescription("Consultar e alterar as regras de segurança do Kon")
    .addSubcommand((subcommand) => subcommand.setName("ver").setDescription("Consultar as configurações atuais"))
    .addSubcommand((subcommand) => subcommand.setName("canal-logs").setDescription("Definir canal privado de logs").addChannelOption((option) => option.setName("canal").setDescription("Canal de texto").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("limite-emojis").setDescription("Ativar e definir o limite de emojis").addIntegerOption((option) => option.setName("maximo").setDescription("Quantidade permitida (0 a 50)").setMinValue(0).setMaxValue(50).setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("filtro-links").setDescription("Ativar ou desativar a política de links").addBooleanOption((option) => option.setName("ativo").setDescription("Estado do filtro").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("filtro-golpes").setDescription("Ativar ou desativar a análise de golpes").addBooleanOption((option) => option.setName("ativo").setDescription("Estado da análise").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("palavra-adicionar").setDescription("Adicionar termo ao filtro").addStringOption((option) => option.setName("termo").setDescription("Termo ou expressão").setMaxLength(80).setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("palavra-remover").setDescription("Remover termo do filtro").addStringOption((option) => option.setName("termo").setDescription("Termo ou expressão").setMaxLength(80).setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("cargo-moderador-adicionar").setDescription("Autorizar cargo a moderar pelo Kon").addRoleOption((option) => option.setName("cargo").setDescription("Cargo").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("cargo-moderador-remover").setDescription("Remover autorização de moderação de um cargo").addRoleOption((option) => option.setName("cargo").setDescription("Cargo").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("cargo-links-adicionar").setDescription("Autorizar cargo a enviar links").addRoleOption((option) => option.setName("cargo").setDescription("Cargo").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("cargo-links-remover").setDescription("Remover autorização de links de um cargo").addRoleOption((option) => option.setName("cargo").setDescription("Cargo").setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("canal-excecao-adicionar").setDescription("Isentar canal dos filtros").addChannelOption((option) => option.setName("canal").setDescription("Canal").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .addSubcommand((subcommand) => subcommand.setName("canal-excecao-remover").setDescription("Remover exceção de canal").addChannelOption((option) => option.setName("canal").setDescription("Canal").addChannelTypes(ChannelType.GuildText).setRequired(true)))
    .setDefaultMemberPermissions(null),
].map((command) => command.toJSON());

export function getKonBotClient(): Client | null {
  return client;
}

export function getKonBotStatus(): {
  botOnline: boolean;
  botName: string | null;
  botId: string | null;
  inviteUrl: string | null;
  botError: boolean;
} {
  const user = client?.user;
  const botOnline = Boolean(user && client?.isReady());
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
  const inviteUrl = user
    ? `https://discord.com/oauth2/authorize?client_id=${user.id}&scope=bot%20applications.commands&permissions=${permissions}`
    : null;
  return {
    botOnline,
    botName: user?.username ?? null,
    botId: user?.id ?? null,
    inviteUrl,
    botError,
  };
}

async function syncGuildCommands(guildId: string): Promise<void> {
  if (!client) return;
  try {
    const guild = await client.guilds.fetch(guildId);
    await guild.commands.set(commands);
    logger.info({ guildId }, "Kon slash commands registered");
  } catch (error) {
    logger.warn({ err: error, guildId }, "Kon could not register slash commands");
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
    await interaction.editReply({ content: safe });
  } else {
    await interaction.reply({ content: safe, ephemeral: true });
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

async function handleCommand(interaction: ChatInputCommandInteraction): Promise<void> {
  if (!interaction.guild) {
    await respond(interaction, "Este comando só pode ser usado dentro de um servidor.");
    return;
  }
  if (interaction.commandName === "ping") {
    await interaction.reply({ content: "Pong! O Kon está online.", ephemeral: true });
    return;
  }
  if (!commands.some((command) => command.name === interaction.commandName)) {
    await interaction.reply({
      content: "Esse comando não está configurado no Kon. Os comandos de moderação disponíveis começam com /warn, /mute e /config.",
      ephemeral: true,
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
    for (const guild of readyClient.guilds.cache.values()) {
      void syncGuildCommands(guild.id);
    }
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
  });
}

export const moderationCommandNames = commands.map((command) => command.name);
