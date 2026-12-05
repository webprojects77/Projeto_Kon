import {
  AttachmentBuilder,
  ChannelType,
  Client,
  EmbedBuilder,
  PermissionFlagsBits,
  SlashCommandBuilder,
  type ChatInputCommandInteraction,
  type GuildMember,
  type TextChannel,
} from "discord.js";
import { canUseKonFeature } from "./kon-permissions";
import {
  cancelKonScheduledAction,
  claimDueKonActions,
  createScheduledKonAction,
  failKonScheduledAction,
  finishKonScheduledAction,
  getKonChannelLock,
  getKonIncidentById,
  getKonReport,
  getModeratorStats,
  listKonReports,
  listMemberNotes,
  pruneMemberHistory,
  recoverStaleKonActions,
  removeKonChannelLock,
  removeMemberNote,
  removeWarningById,
  saveKonChannelLock,
  searchKonIncidents,
  updateKonIncidentSummary,
  updateKonReport,
  createKonReport,
  createMemberNote,
} from "./kon-moderation-store";
import {
  clearMemberWarnings,
  createKonAuditEvent,
  getKonConfig,
  getKonConfigSnapshot,
  listMemberWarnings,
  searchKonAuditEvents,
  saveKonConfig,
} from "./kon-store";
import { recordManualAction } from "./kon-moderation";
import { logger } from "./logger";

const moderatorCommands = [
  new SlashCommandBuilder()
    .setName("warn")
    .setDescription("Gerenciar advertências de um membro")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("add")
        .setDescription("Advertir um membro")
        .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("remove")
        .setDescription("Remover uma advertência pelo número do caso")
        .addIntegerOption((option) => option.setName("caso").setDescription("Número do caso").setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("clear")
        .setDescription("Limpar advertências ativas de um membro")
        .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true)),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("warns")
    .setDescription("Consultar advertências ativas de um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("mute")
    .setDescription("Aplicar timeout em um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addIntegerOption((option) => option.setName("minutos").setDescription("Duração de 1 a 40320 minutos").setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("unmute")
    .setDescription("Remover timeout de um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("timeout")
    .setDescription("Aplicar timeout em um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addIntegerOption((option) => option.setName("minutos").setDescription("Duração de 1 a 40320 minutos").setMinValue(1).setMaxValue(40320).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("untimeout")
    .setDescription("Remover timeout de um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("kick")
    .setDescription("Expulsar um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("ban")
    .setDescription("Banir um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .addIntegerOption((option) => option.setName("apagar_dias").setDescription("Apagar mensagens dos últimos 0 a 7 dias").setMinValue(0).setMaxValue(7))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("unban")
    .setDescription("Remover banimento de um usuário")
    .addStringOption((option) => option.setName("usuario_id").setDescription("ID numérico do usuário").setMinLength(5).setMaxLength(25).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("tempban")
    .setDescription("Banir temporariamente um membro")
    .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
    .addIntegerOption((option) => option.setName("horas").setDescription("Duração de 1 a 744 horas").setMinValue(1).setMaxValue(744).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("slowmode")
    .setDescription("Definir o intervalo entre mensagens neste canal")
    .addIntegerOption((option) => option.setName("segundos").setDescription("0 desativa; máximo 21600").setMinValue(0).setMaxValue(21600).setRequired(true))
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("lockdown")
    .setDescription("Bloquear ou restaurar envio neste canal")
    .addStringOption((option) =>
      option
        .setName("acao")
        .setDescription("Ação de bloqueio")
        .setChoices(
          { name: "Bloquear", value: "lock" },
          { name: "Restaurar", value: "unlock" },
        )
        .setRequired(true),
    )
    .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("case")
    .setDescription("Consultar ou editar um caso de moderação")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("view")
        .setDescription("Consultar um caso")
        .addIntegerOption((option) => option.setName("id").setDescription("Número do caso").setMinValue(1).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("edit")
        .setDescription("Corrigir o resumo de um caso")
        .addIntegerOption((option) => option.setName("id").setDescription("Número do caso").setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName("resumo").setDescription("Novo resumo").setMaxLength(1000).setRequired(true)),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("modstats")
    .setDescription("Ver ações registradas por moderador")
    .addIntegerOption((option) => option.setName("dias").setDescription("Período de 1 a 365 dias").setMinValue(1).setMaxValue(365))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("notes")
    .setDescription("Gerenciar notas internas de membros")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("add")
        .setDescription("Adicionar uma nota interna")
        .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true))
        .addStringOption((option) => option.setName("nota").setDescription("Informação interna, sem conversa completa").setMaxLength(1000).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("list")
        .setDescription("Consultar notas internas")
        .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("remove")
        .setDescription("Remover uma nota pelo número")
        .addIntegerOption((option) => option.setName("id").setDescription("Número da nota").setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo").setMaxLength(500).setRequired(true)),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("report")
    .setDescription("Enviar uma denúncia privada para a equipe")
    .addStringOption((option) => option.setName("motivo").setDescription("Descreva o problema sem incluir dados desnecessários").setMaxLength(1500).setRequired(true))
    .addUserOption((option) => option.setName("membro").setDescription("Membro envolvido, se aplicável"))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("reports")
    .setDescription("Consultar e administrar denúncias")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("list")
        .setDescription("Listar denúncias")
        .addStringOption((option) =>
          option
            .setName("estado")
            .setDescription("Filtrar por estado")
            .setChoices(
              { name: "Abertas", value: "open" },
              { name: "Atribuídas", value: "assigned" },
              { name: "Encerradas", value: "closed" },
            ),
        ),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("view")
        .setDescription("Consultar uma denúncia")
        .addIntegerOption((option) => option.setName("id").setDescription("Número da denúncia").setMinValue(1).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("close")
        .setDescription("Encerrar uma denúncia")
        .addIntegerOption((option) => option.setName("id").setDescription("Número da denúncia").setMinValue(1).setRequired(true))
        .addStringOption((option) => option.setName("resumo").setDescription("Resultado ou motivo do encerramento").setMaxLength(500).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("assign")
        .setDescription("Atribuir uma denúncia a um moderador")
        .addIntegerOption((option) => option.setName("id").setDescription("Número da denúncia").setMinValue(1).setRequired(true))
        .addUserOption((option) => option.setName("moderador").setDescription("Moderador responsável").setRequired(true)),
    )
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("modlogs")
    .setDescription("Pesquisar ou exportar registros de auditoria")
    .addUserOption((option) => option.setName("moderador").setDescription("Filtrar pelo autor"))
    .addUserOption((option) => option.setName("membro").setDescription("Filtrar pelo alvo"))
    .addStringOption((option) => option.setName("funcionalidade").setDescription("Ex.: moderation.warn").setMaxLength(64))
    .addStringOption((option) => option.setName("acao").setDescription("Tipo de ação").setMaxLength(64))
    .addStringOption((option) => option.setName("buscar").setDescription("Texto do resumo").setMaxLength(100))
    .addIntegerOption((option) => option.setName("quantidade").setDescription("De 1 a 100 registros").setMinValue(1).setMaxValue(100))
    .addBooleanOption((option) => option.setName("exportar").setDescription("Enviar um CSV privado"))
    .setDefaultMemberPermissions(null),
  new SlashCommandBuilder()
    .setName("history")
    .setDescription("Consultar ou aplicar retenção ao histórico")
    .addSubcommand((subcommand) =>
      subcommand
        .setName("member")
        .setDescription("Consultar histórico de um membro")
        .addUserOption((option) => option.setName("membro").setDescription("Membro").setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("retention")
        .setDescription("Definir retenção dos registros de moderação")
        .addIntegerOption((option) => option.setName("dias").setDescription("De 30 a 3650 dias").setMinValue(30).setMaxValue(3650).setRequired(true)),
    )
    .addSubcommand((subcommand) =>
      subcommand
        .setName("prune")
        .setDescription("Remover ocorrências anteriores à retenção configurada")
        .addStringOption((option) => option.setName("motivo").setDescription("Motivo administrativo").setMaxLength(500).setRequired(true)),
    )
    .setDefaultMemberPermissions(null),
].map((command) => command.toJSON());

export const moderationCommandNames = moderatorCommands.map((command) => command.name);
export const moderationCommandDefinitions = moderatorCommands;

function safeCsv(value: string | number | null): string {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

async function reply(interaction: ChatInputCommandInteraction, content: string): Promise<void> {
  const safe = content.slice(0, 1900);
  if (interaction.deferred || interaction.replied) {
    await interaction.editReply({ content: safe, allowedMentions: { parse: [] } });
  } else {
    await interaction.reply({
      content: safe,
      ephemeral: true,
      allowedMentions: { parse: [] },
    });
  }
}

async function auditFailure(
  interaction: ChatInputCommandInteraction,
  feature: string,
  action: string,
  result: "denied" | "failed",
): Promise<void> {
  if (!interaction.guild) return;
  await createKonAuditEvent({
    guildId: interaction.guild.id,
    actorId: interaction.user.id,
    targetId: null,
    feature,
    action,
    result,
    summary: `Tentativa de ${action} por comando; resultado ${result}.`,
  }).catch((error: unknown) => {
    logger.error(
      { err: error, guildId: interaction.guildId, command: interaction.commandName },
      "Kon could not record a moderation command failure",
    );
  });
}

async function loadAuthorizedActor(
  interaction: ChatInputCommandInteraction,
  feature: string,
): Promise<{ actor: GuildMember; config: Awaited<ReturnType<typeof getKonConfig>> } | null> {
  const guild = interaction.guild;
  if (!guild) {
    await reply(interaction, "Este comando só pode ser usado dentro de um servidor.");
    return null;
  }
  const actor = await guild.members.fetch(interaction.user.id).catch(() => null);
  const config = await getKonConfig(guild.id);
  if (!actor || !canUseKonFeature(actor, config, feature)) {
    await auditFailure(interaction, feature, interaction.commandName, "denied");
    await reply(interaction, "Seu usuário ou cargo não está autorizado para esta funcionalidade.");
    return null;
  }
  return { actor, config };
}

async function getBotMember(guildId: string, client: Client): Promise<GuildMember | null> {
  const guild = client.guilds.cache.get(guildId);
  if (!guild) return null;
  return guild.members.me ?? (await guild.members.fetchMe().catch(() => null));
}

function hasRoleHierarchy(
  actor: GuildMember,
  target: GuildMember,
  bot: GuildMember,
): boolean {
  if (target.id === actor.id || target.id === bot.id) return false;
  if (target.id === target.guild.ownerId) return false;
  const actorIsOwner = actor.id === actor.guild.ownerId;
  const actorCanModerate =
    actorIsOwner || target.roles.highest.comparePositionTo(actor.roles.highest) < 0;
  const botCanModerate =
    target.roles.highest.comparePositionTo(bot.roles.highest) < 0;
  return actorCanModerate && botCanModerate;
}

async function getModerationTarget(
  interaction: ChatInputCommandInteraction,
  userId: string,
  client: Client,
): Promise<GuildMember | null> {
  if (!interaction.guild) return null;
  const target = await interaction.guild.members.fetch(userId).catch(() => null);
  if (!target) {
    await reply(interaction, "Esse membro não está no servidor.");
    return null;
  }
  const bot = await getBotMember(interaction.guild.id, client);
  const actor = await interaction.guild.members.fetch(interaction.user.id).catch(() => null);
  if (!bot || !actor || !hasRoleHierarchy(actor, target, bot)) {
    await reply(interaction, "A hierarquia de cargos não permite essa ação.");
    return null;
  }
  return target;
}

async function botCan(
  interaction: ChatInputCommandInteraction,
  permission: bigint,
  client: Client,
): Promise<boolean> {
  if (!interaction.guild) return false;
  const bot = await getBotMember(interaction.guild.id, client);
  if (bot?.permissions.has(permission)) return true;
  await auditFailure(interaction, "moderation", "missing_bot_permission", "failed");
  await reply(interaction, "O Kon não tem a permissão do Discord necessária para essa ação.");
  return false;
}

async function sendReportAlert(
  client: Client,
  guildId: string,
  report: Awaited<ReturnType<typeof createKonReport>>,
): Promise<boolean> {
  const config = await getKonConfig(guildId);
  if (!config.logChannelId) return false;
  const channel = await client.channels.fetch(config.logChannelId).catch(() => null);
  if (!channel?.isTextBased() || !("send" in channel)) return false;
  const embed = new EmbedBuilder()
    .setTitle(`Nova denúncia #${report.id}`)
    .setColor(0xf1c40f)
    .addFields(
      { name: "Denunciante", value: `<@${report.reporterId}>`, inline: true },
      { name: "Membro citado", value: report.targetId ? `<@${report.targetId}>` : "Não informado", inline: true },
      { name: "Motivo", value: report.reason.slice(0, 900) },
    )
    .setTimestamp(report.createdAt);
  await channel.send({ embeds: [embed], allowedMentions: { parse: [] } });
  return true;
}

function formatIncident(row: Awaited<ReturnType<typeof searchKonIncidents>>[number]): string {
  return `#${row.id} · <@${row.userId}> · ${row.rule}/${row.action} · ${row.summary} · ${row.createdAt.toLocaleString("pt-BR")}`;
}

async function handleReports(
  interaction: ChatInputCommandInteraction,
  client: Client,
): Promise<void> {
  const guild = interaction.guild!;
  const subcommand = interaction.options.getSubcommand();
  const access = await loadAuthorizedActor(interaction, "reports.manage");
  if (!access) return;

  if (subcommand === "list") {
    const status = interaction.options.getString("estado") ?? undefined;
    const rows = await listKonReports(guild.id, status, 20);
    await reply(
      interaction,
      rows.length
        ? rows
            .map((row) =>
              `#${row.id} · ${row.status} · <@${row.reporterId}> · ${row.targetId ? `<@${row.targetId}>` : "sem alvo"} · ${row.reason.slice(0, 120)}`,
            )
            .join("\n")
        : "Nenhuma denúncia encontrada.",
    );
    return;
  }

  const reportId = interaction.options.getInteger("id", true);
  const report = await getKonReport(guild.id, reportId);
  if (!report) {
    await reply(interaction, "Denúncia não encontrada neste servidor.");
    return;
  }
  if (subcommand === "view") {
    await reply(
      interaction,
      [
        `**Denúncia #${report.id}**`,
        `Estado: ${report.status}`,
        `Denunciante: <@${report.reporterId}>`,
        `Membro: ${report.targetId ? `<@${report.targetId}>` : "não informado"}`,
        `Responsável: ${report.assignedTo ? `<@${report.assignedTo}>` : "não atribuído"}`,
        `Motivo: ${report.reason}`,
        `Criada: ${report.createdAt.toLocaleString("pt-BR")}`,
        report.closeSummary ? `Encerramento: ${report.closeSummary}` : "",
      ]
        .filter(Boolean)
        .join("\n"),
    );
    return;
  }

  if (subcommand === "close") {
    const summary = interaction.options.getString("resumo", true);
    await updateKonReport(guild.id, report.id, {
      status: "closed",
      closedAt: new Date(),
      closeSummary: summary,
    });
    await createKonAuditEvent({
      guildId: guild.id,
      actorId: interaction.user.id,
      targetId: report.targetId,
      feature: "reports",
      action: "report_closed",
      summary: `Denúncia #${report.id} encerrada: ${summary}`,
    });
    await reply(interaction, `Denúncia #${report.id} encerrada.`);
    return;
  }

  const moderator = interaction.options.getUser("moderador", true);
  const moderatorMember = await guild.members.fetch(moderator.id).catch(() => null);
  if (!moderatorMember) {
    await reply(interaction, "O moderador indicado não pertence a este servidor.");
    return;
  }
  await updateKonReport(guild.id, report.id, {
    status: "assigned",
    assignedTo: moderator.id,
  });
  await createKonAuditEvent({
    guildId: guild.id,
    actorId: interaction.user.id,
    targetId: report.targetId,
    feature: "reports",
    action: "report_assigned",
    summary: `Denúncia #${report.id} atribuída a ${moderator.id}.`,
  });
  await reply(interaction, `Denúncia #${report.id} atribuída a <@${moderator.id}>.`);
  void client;
}

export async function handleModerationCommand(
  interaction: ChatInputCommandInteraction,
  client: Client | null,
): Promise<boolean> {
  if (!moderationCommandNames.includes(interaction.commandName)) return false;
  if (!client) {
    await reply(interaction, "O serviço do Kon não está pronto para executar esta ação.");
    return true;
  }
  if (!interaction.guild) {
    await reply(interaction, "Este comando só pode ser usado dentro de um servidor.");
    return true;
  }
  await interaction.deferReply({ ephemeral: true });
  const guild = interaction.guild;

  try {
    if (interaction.commandName === "report") {
      const reason = interaction.options.getString("motivo", true);
      const target = interaction.options.getUser("membro");
      if (target && !guild.members.cache.has(target.id)) {
        const targetMember = await guild.members.fetch(target.id).catch(() => null);
        if (!targetMember) {
          await reply(interaction, "O membro indicado não está neste servidor.");
          return true;
        }
      }
      const report = await createKonReport({
        guildId: guild.id,
        reporterId: interaction.user.id,
        targetId: target?.id ?? null,
        channelId: interaction.channelId,
        messageId: null,
        reason,
      });
      await createKonAuditEvent({
        guildId: guild.id,
        actorId: interaction.user.id,
        targetId: target?.id ?? null,
        feature: "reports",
        action: "report_submitted",
        summary: `Denúncia #${report.id} recebida.`,
      });
      const notified = await sendReportAlert(client, guild.id, report).catch((error: unknown) => {
        logger.warn({ err: error, guildId: guild.id, reportId: report.id }, "Kon report alert failed");
        return false;
      });
      if (!notified) {
        await createKonAuditEvent({
          guildId: guild.id,
          actorId: client.user?.id ?? "kon",
          targetId: report.targetId,
          feature: "reports",
          action: "report_alert_failed",
          result: "failed",
          summary: `A denúncia #${report.id} foi salva, mas a equipe não pôde ser notificada.`,
        });
      }
      await reply(
        interaction,
        notified
          ? `Denúncia #${report.id} enviada à equipe.`
          : `Denúncia #${report.id} registrada. A equipe ainda precisa configurar um canal privado de logs.`,
      );
      return true;
    }

    if (interaction.commandName === "reports") {
      await handleReports(interaction, client);
      return true;
    }

    if (interaction.commandName === "notes") {
      const subcommand = interaction.options.getSubcommand();
      const access = await loadAuthorizedActor(interaction, "notes");
      if (!access) return true;
      if (subcommand === "add") {
        const user = interaction.options.getUser("membro", true);
        const member = await guild.members.fetch(user.id).catch(() => null);
        if (!member) {
          await reply(interaction, "O membro indicado não pertence a este servidor.");
          return true;
        }
        const note = await createMemberNote({
          guildId: guild.id,
          memberId: user.id,
          authorId: interaction.user.id,
          note: interaction.options.getString("nota", true),
        });
        await createKonAuditEvent({
          guildId: guild.id,
          actorId: interaction.user.id,
          targetId: user.id,
          feature: "notes",
          action: "note_added",
          summary: `Nota interna #${note.id} adicionada ao histórico do membro.`,
        });
        await reply(interaction, `Nota interna #${note.id} adicionada para <@${user.id}>.`);
        return true;
      }
      if (subcommand === "list") {
        const user = interaction.options.getUser("membro", true);
        const notes = await listMemberNotes(guild.id, user.id);
        await reply(
          interaction,
          notes.length
            ? notes
                .slice(0, 10)
                .map((note) => `#${note.id} · ${note.note} · ${note.createdAt.toLocaleString("pt-BR")} · por <@${note.authorId}>`)
                .join("\n")
            : `Nenhuma nota ativa para <@${user.id}>.`,
        );
        return true;
      }
      const noteId = interaction.options.getInteger("id", true);
      const removed = await removeMemberNote(
        guild.id,
        noteId,
        interaction.user.id,
        interaction.options.getString("motivo", true),
      );
      if (!removed) {
        await reply(interaction, "Nota ativa não encontrada neste servidor.");
        return true;
      }
      await createKonAuditEvent({
        guildId: guild.id,
        actorId: interaction.user.id,
        targetId: null,
        feature: "notes",
        action: "note_removed",
        summary: `Nota interna #${noteId} removida; o conteúdo foi apagado.`,
      });
      await reply(interaction, `Nota #${noteId} removida; o registro da ação foi preservado.`);
      return true;
    }

    if (interaction.commandName === "warn") {
      const access = await loadAuthorizedActor(interaction, "moderation.warn");
      if (!access) return true;
      const subcommand = interaction.options.getSubcommand();
      if (subcommand === "add") {
        const user = interaction.options.getUser("membro", true);
        const target = await getModerationTarget(interaction, user.id, client);
        if (!target) return true;
        const reason = interaction.options.getString("motivo", true);
        const caseId = await recordManualAction(
          guild,
          user.id,
          "warn",
          "warn",
          reason,
          interaction.user.id,
          true,
        );
        await reply(interaction, `Advertência registrada para <@${user.id}>. Caso #${caseId}.`);
        return true;
      }
      if (subcommand === "remove") {
        const caseId = interaction.options.getInteger("caso", true);
        const incident = await getKonIncidentById(guild.id, caseId);
        if (!incident?.isWarning || incident.clearedAt) {
          await reply(interaction, "Advertência ativa não encontrada neste servidor.");
          return true;
        }
        const removed = await removeWarningById(guild.id, caseId);
        if (!removed) {
          await reply(interaction, "A advertência já foi removida ou não existe.");
          return true;
        }
        await recordManualAction(
          guild,
          incident.userId,
          "warn_remove",
          "warning_removed",
          `Caso #${caseId} removido. Motivo: ${interaction.options.getString("motivo", true)}`,
          interaction.user.id,
        );
        await reply(interaction, `Advertência do caso #${caseId} removida; a auditoria foi mantida.`);
        return true;
      }
      const user = interaction.options.getUser("membro", true);
      const cleared = await clearMemberWarnings(guild.id, user.id);
      await recordManualAction(
        guild,
        user.id,
        "warn_clear",
        "warnings_cleared",
        `${cleared} advertência(s) limpa(s). Motivo: ${interaction.options.getString("motivo", true)}`,
        interaction.user.id,
      );
      await reply(interaction, `${cleared} advertência(s) ativa(s) limpa(s) de <@${user.id}>.`);
      return true;
    }

    if (interaction.commandName === "warns") {
      const access = await loadAuthorizedActor(interaction, "moderation.warn");
      if (!access) return true;
      const user = interaction.options.getUser("membro", true);
      const warnings = await listMemberWarnings(guild.id, user.id);
      await reply(
        interaction,
        warnings.length
          ? warnings
              .slice(0, 12)
              .map((warning, index) => `${index + 1}. Caso #${warning.id} · ${warning.rule} — ${warning.summary} (${warning.createdAt.toLocaleString("pt-BR")})`)
              .join("\n")
          : `Nenhuma advertência ativa para <@${user.id}>.`,
      );
      return true;
    }

    if (["mute", "unmute", "timeout", "untimeout"].includes(interaction.commandName)) {
      const access = await loadAuthorizedActor(interaction, "moderation.timeout");
      if (!access) return true;
      const user = interaction.options.getUser("membro", true);
      const target = await getModerationTarget(interaction, user.id, client);
      if (!target) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.ModerateMembers, client))) return true;
      const reason = interaction.options.getString("motivo", true);
      const isMute = interaction.commandName === "mute" || interaction.commandName === "timeout";
      if (isMute) {
        const minutes = interaction.options.getInteger("minutos", true);
        await target.timeout(minutes * 60_000, reason);
        await recordManualAction(
          guild,
          user.id,
          "timeout",
          `timeout_${minutes}m`,
          `Timeout de ${minutes} minuto(s). Motivo: ${reason}`,
          interaction.user.id,
        );
        await reply(interaction, `Timeout de ${minutes} minuto(s) aplicado a <@${user.id}>.`);
      } else {
        await target.timeout(null, reason);
        await recordManualAction(
          guild,
          user.id,
          "timeout",
          "timeout_removed",
          `Timeout removido. Motivo: ${reason}`,
          interaction.user.id,
        );
        await reply(interaction, `Timeout removido de <@${user.id}>.`);
      }
      return true;
    }

    if (interaction.commandName === "kick") {
      const access = await loadAuthorizedActor(interaction, "moderation.kick");
      if (!access) return true;
      const user = interaction.options.getUser("membro", true);
      const target = await getModerationTarget(interaction, user.id, client);
      if (!target) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.KickMembers, client))) return true;
      const reason = interaction.options.getString("motivo", true);
      await target.kick(reason);
      await recordManualAction(guild, user.id, "kick", "kick", reason, interaction.user.id);
      await reply(interaction, `<@${user.id}> foi expulso.`);
      return true;
    }

    if (interaction.commandName === "ban" || interaction.commandName === "tempban") {
      const access = await loadAuthorizedActor(interaction, "moderation.ban");
      if (!access) return true;
      const user = interaction.options.getUser("membro", true);
      const target = await getModerationTarget(interaction, user.id, client);
      if (!target) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.BanMembers, client))) return true;
      const reason = interaction.options.getString("motivo", true);
      if (interaction.commandName === "tempban") {
        const hours = interaction.options.getInteger("horas", true);
        const scheduled = await createScheduledKonAction({
          guildId: guild.id,
          kind: "tempban_expire",
          payload: { userId: user.id, reason: `Fim do banimento temporário: ${reason}` },
          runAt: new Date(Date.now() + hours * 3_600_000),
          createdBy: interaction.user.id,
        });
        try {
          await target.ban({ reason });
        } catch (error) {
          await cancelKonScheduledAction(scheduled.id, "A aplicação do banimento falhou.");
          throw error;
        }
        await recordManualAction(
          guild,
          user.id,
          "tempban",
          `tempban_${hours}h`,
          `Banimento temporário de ${hours} hora(s). Motivo: ${reason}`,
          interaction.user.id,
        );
        await reply(interaction, `<@${user.id}> foi banido por ${hours} hora(s).`);
      } else {
        const days = interaction.options.getInteger("apagar_dias") ?? 0;
        await target.ban({ deleteMessageSeconds: days * 86_400, reason });
        await recordManualAction(guild, user.id, "ban", "ban", reason, interaction.user.id);
        await reply(interaction, `<@${user.id}> foi banido.`);
      }
      return true;
    }

    if (interaction.commandName === "unban") {
      const access = await loadAuthorizedActor(interaction, "moderation.ban");
      if (!access) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.BanMembers, client))) return true;
      const userId = interaction.options.getString("usuario_id", true);
      if (!/^\d{5,25}$/.test(userId)) {
        await reply(interaction, "O ID do usuário deve conter apenas números.");
        return true;
      }
      const ban = await guild.bans.fetch(userId).catch(() => null);
      if (!ban) {
        await reply(interaction, "Esse usuário não está banido neste servidor.");
        return true;
      }
      const reason = interaction.options.getString("motivo", true);
      await guild.members.unban(userId, reason);
      await recordManualAction(guild, userId, "unban", "unban", reason, interaction.user.id);
      await reply(interaction, `Banimento removido de ${ban.user.username}.`);
      return true;
    }

    if (interaction.commandName === "slowmode") {
      const access = await loadAuthorizedActor(interaction, "moderation.slowmode");
      if (!access) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.ManageChannels, client))) return true;
      const channel = interaction.channel;
      if (!channel || channel.type !== ChannelType.GuildText) {
        await reply(interaction, "Use este comando em um canal de texto comum.");
        return true;
      }
      const seconds = interaction.options.getInteger("segundos", true);
      const reason = interaction.options.getString("motivo", true);
      await (channel as TextChannel).setRateLimitPerUser(seconds, reason);
      await recordManualAction(
        guild,
        interaction.user.id,
        "slowmode",
        `slowmode_${seconds}s`,
        `Slowmode definido para ${seconds} segundo(s). Motivo: ${reason}`,
        interaction.user.id,
      );
      await reply(interaction, seconds ? `Slowmode definido para ${seconds} segundo(s).` : "Slowmode desativado.");
      return true;
    }

    if (interaction.commandName === "lockdown") {
      const access = await loadAuthorizedActor(interaction, "moderation.lockdown");
      if (!access) return true;
      if (!(await botCan(interaction, PermissionFlagsBits.ManageChannels, client))) return true;
      const channel = interaction.channel;
      if (!channel || channel.type !== ChannelType.GuildText) {
        await reply(interaction, "Use este comando em um canal de texto comum.");
        return true;
      }
      const action = interaction.options.getString("acao", true);
      const reason = interaction.options.getString("motivo", true);
      const lock = await getKonChannelLock(guild.id, channel.id);
      if (action === "lock") {
        if (!lock) {
          const currentOverwrite = channel.permissionOverwrites.cache.get(guild.id);
          const originalSendMessages = currentOverwrite?.allow.has(PermissionFlagsBits.SendMessages)
            ? "allow"
            : currentOverwrite?.deny.has(PermissionFlagsBits.SendMessages)
              ? "deny"
              : "neutral";
          await saveKonChannelLock({
            guildId: guild.id,
            channelId: channel.id,
            originalSendMessages,
            lockedBy: interaction.user.id,
          });
        }
        await channel.permissionOverwrites.edit(guild.roles.everyone, {
          SendMessages: false,
        }, { reason });
        await recordManualAction(
          guild,
          interaction.user.id,
          "lockdown",
          "channel_locked",
          `Canal #${channel.name} bloqueado. Motivo: ${reason}`,
          interaction.user.id,
        );
        await reply(interaction, `Canal <#${channel.id}> bloqueado; o estado anterior foi guardado para restauração.`);
        return true;
      }
      if (!lock) {
        await reply(interaction, "Não há um bloqueio do Kon salvo para restaurar neste canal.");
        return true;
      }
      await channel.permissionOverwrites.edit(guild.roles.everyone, {
        SendMessages:
          lock.originalSendMessages === "allow"
            ? true
            : lock.originalSendMessages === "deny"
              ? false
              : null,
      }, { reason });
      await removeKonChannelLock(guild.id, channel.id);
      await recordManualAction(
        guild,
        interaction.user.id,
        "lockdown",
        "channel_unlocked",
        `Permissão anterior de envio restaurada em #${channel.name}. Motivo: ${reason}`,
        interaction.user.id,
      );
      await reply(interaction, `Permissão anterior de envio restaurada em <#${channel.id}>.`);
      return true;
    }

    if (interaction.commandName === "case") {
      const access = await loadAuthorizedActor(interaction, "moderation.case");
      if (!access) return true;
      const caseId = interaction.options.getInteger("id", true);
      const subcommand = interaction.options.getSubcommand();
      const incident = await getKonIncidentById(guild.id, caseId);
      if (!incident) {
        await reply(interaction, "Caso não encontrado neste servidor.");
        return true;
      }
      if (subcommand === "view") {
        await reply(
          interaction,
          [
            `**Caso #${incident.id}**`,
            `Membro: <@${incident.userId}>`,
            `Regra/ação: ${incident.rule}/${incident.action}`,
            `Gravidade: ${incident.severity}`,
            `Resumo: ${incident.summary}`,
            `Autor: ${incident.moderatorId ? `<@${incident.moderatorId}>` : "Kon"}`,
            `Data: ${incident.createdAt.toLocaleString("pt-BR")}`,
          ].join("\n"),
        );
        return true;
      }
      const summary = interaction.options.getString("resumo", true);
      await updateKonIncidentSummary(guild.id, caseId, summary);
      await createKonAuditEvent({
        guildId: guild.id,
        actorId: interaction.user.id,
        targetId: incident.userId,
        feature: "moderation.case",
        action: "case_edited",
        summary: `Resumo do caso #${caseId} corrigido.`,
      });
      await reply(interaction, `Resumo do caso #${caseId} atualizado; a alteração foi auditada.`);
      return true;
    }

    if (interaction.commandName === "modstats") {
      const access = await loadAuthorizedActor(interaction, "moderation.stats");
      if (!access) return true;
      const days = interaction.options.getInteger("dias") ?? 30;
      const rows = await getModeratorStats(guild.id, days);
      await reply(
        interaction,
        rows.length
          ? `Ações registradas nos últimos ${days} dias:\n${rows.slice(0, 15).map((row) => `<@${row.moderatorId}> — ${row.actionCount}`).join("\n")}`
          : "Não há ações administrativas no período.",
      );
      return true;
    }

    if (interaction.commandName === "modlogs") {
      const access = await loadAuthorizedActor(interaction, "logs");
      if (!access) return true;
      const member = interaction.options.getUser("membro");
      const moderator = interaction.options.getUser("moderador");
      const feature = interaction.options.getString("funcionalidade") ?? undefined;
      const action = interaction.options.getString("acao") ?? undefined;
      const search = interaction.options.getString("buscar") ?? undefined;
      const limit = interaction.options.getInteger("quantidade") ?? 25;
      const rows = await searchKonAuditEvents(guild.id, {
        targetId: member?.id,
        actorId: moderator?.id,
        feature,
        action,
        search,
        limit: interaction.options.getBoolean("exportar") ? 500 : limit,
      });
      if (interaction.options.getBoolean("exportar")) {
        const csv = [
          ["id", "actorId", "targetId", "feature", "action", "result", "summary", "createdAt"]
            .map(safeCsv)
            .join(","),
          ...rows.map((row) =>
            [row.id, row.actorId, row.targetId, row.feature, row.action, row.result, row.summary, row.createdAt.toISOString()]
              .map(safeCsv)
              .join(","),
          ),
        ].join("\r\n");
        await interaction.editReply({
          content: `${rows.length} registro(s) exportado(s).`,
          files: [
            new AttachmentBuilder(Buffer.from(`\uFEFF${csv}`, "utf8"), {
              name: `kon-audit-${guild.id}.csv`,
            }),
          ],
          allowedMentions: { parse: [] },
        });
        return true;
      }
      await reply(
        interaction,
        rows.length
          ? rows
              .slice(0, limit)
              .map((row) => `#${row.id} · <@${row.actorId}> → ${row.targetId ? `<@${row.targetId}>` : "—"} · ${row.feature}/${row.action} · ${row.summary} · ${row.createdAt.toLocaleString("pt-BR")}`)
              .join("\n")
          : "Nenhum registro encontrado para esses filtros.",
      );
      return true;
    }

    if (interaction.commandName === "history") {
      const subcommand = interaction.options.getSubcommand();
      const access = await loadAuthorizedActor(
        interaction,
        subcommand === "member" ? "history.read" : "history.retention",
      );
      if (!access) return true;
      if (subcommand === "member") {
        const user = interaction.options.getUser("membro", true);
        const rows = await searchKonIncidents(guild.id, {
          userId: user.id,
          limit: 25,
        });
        await reply(
          interaction,
          rows.length
            ? rows.map(formatIncident).join("\n")
            : `Não há ocorrências registradas para <@${user.id}>.`,
        );
        return true;
      }
      if (subcommand === "retention") {
        const days = interaction.options.getInteger("dias", true);
        const current = await getKonConfigSnapshot(guild.id);
        await saveKonConfig(
          guild.id,
          { ...current.config, historyRetentionDays: days },
          interaction.user.id,
          current.revision,
        );
        await createKonAuditEvent({
          guildId: guild.id,
          actorId: interaction.user.id,
          targetId: null,
          feature: "history",
          action: "retention_changed",
          summary: `Retenção de ocorrências definida para ${days} dias.`,
        });
        await reply(interaction, `A retenção foi definida para ${days} dias. A auditoria administrativa continuará preservada.`);
        return true;
      }
      const reason = interaction.options.getString("motivo", true);
      const removed = await pruneMemberHistory(guild.id, access.config.historyRetentionDays);
      await createKonAuditEvent({
        guildId: guild.id,
        actorId: interaction.user.id,
        targetId: null,
        feature: "history",
        action: "history_pruned",
        summary: `${removed} ocorrência(s) anterior(es) a ${access.config.historyRetentionDays} dias removida(s). Motivo: ${reason}`,
      });
      await reply(
        interaction,
        `${removed} ocorrência(s) antigas removidas conforme a retenção de ${access.config.historyRetentionDays} dias. A auditoria foi preservada.`,
      );
      return true;
    }

    await reply(interaction, "Esse comando não tem uma operação disponível.");
    return true;
  } catch (error) {
    logger.error(
      {
        err: error,
        guildId: guild.id,
        userId: interaction.user.id,
        command: interaction.commandName,
      },
      "Kon moderation command failed",
    );
    await auditFailure(
      interaction,
      interaction.commandName === "reports" ? "reports" : "moderation",
      interaction.commandName,
      "failed",
    );
    await reply(interaction, "Não foi possível concluir a ação. Confira as permissões do Kon, a hierarquia de cargos e tente novamente.");
    return true;
  }
}

export async function processDueKonActions(client: Client): Promise<void> {
  try {
    await recoverStaleKonActions();
    const actions = await claimDueKonActions(25);
    for (const action of actions) {
      const payload = action.payload;
      try {
        if (action.kind !== "tempban_expire") {
          await failKonScheduledAction(
            action.id,
            5,
            `Tipo de tarefa não suportado: ${action.kind}`,
          );
          continue;
        }
        const userId = typeof payload.userId === "string" ? payload.userId : "";
        if (!/^\d{5,25}$/.test(userId)) {
          throw new Error("scheduled_action_invalid_user_id");
        }
        const guild = await client.guilds.fetch(action.guildId);
        const ban = await guild.bans.fetch(userId).catch(() => null);
        if (ban) {
          const reason =
            typeof payload.reason === "string"
              ? payload.reason.slice(0, 500)
              : "Fim do banimento temporário.";
          await guild.members.unban(userId, reason);
          await recordManualAction(
            guild,
            userId,
            "tempban",
            "tempban_expired",
            "Banimento temporário encerrado automaticamente.",
            client.user?.id ?? "kon",
          );
        }
        await finishKonScheduledAction(action.id);
      } catch (error) {
        const attempts = action.attempts + 1;
        await failKonScheduledAction(
          action.id,
          attempts,
          error instanceof Error ? error.message : "scheduled_action_failed",
        );
        await createKonAuditEvent({
          guildId: action.guildId,
          actorId: client.user?.id ?? "kon",
          targetId: typeof payload.userId === "string" ? payload.userId : null,
          feature: "moderation.tempban",
          action: "scheduled_unban_failed",
          result: "failed",
          summary: `A expiração do banimento temporário falhou na tentativa ${attempts}.`,
        }).catch(() => undefined);
        logger.error(
          { err: error, guildId: action.guildId, scheduledActionId: action.id },
          "Kon scheduled tempban expiration failed",
        );
      }
    }
  } catch (error) {
    logger.error({ err: error }, "Kon scheduled action polling failed");
  }
}
