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
  CheckKonGuildPermissionBody,
  CheckKonGuildPermissionParams,
  CheckKonGuildPermissionResponse,
  GetKonGuildPermissionsParams,
  GetKonGuildPermissionsResponse,
  SearchKonGuildAuditBody,
  SearchKonGuildAuditParams,
  SearchKonGuildAuditResponse,
  ExportKonGuildAuditBody,
  ExportKonGuildAuditParams,
  SearchKonGuildIncidentsBody,
  SearchKonGuildIncidentsParams,
  SearchKonGuildIncidentsResponse,
  SearchKonGuildReportsBody,
  SearchKonGuildReportsParams,
  SearchKonGuildReportsResponse,
  GetKonGuildReportParams,
  GetKonGuildReportResponse,
  UpdateKonGuildReportBody,
  UpdateKonGuildReportParams,
  UpdateKonGuildReportResponse,
  GetKonMemberNotesParams,
  GetKonMemberNotesResponse,
  CreateKonMemberNoteBody,
  CreateKonMemberNoteParams,
  CreateKonMemberNoteResponse,
  DeleteKonMemberNoteBody,
  DeleteKonMemberNoteParams,
  GetKonSessionResponse,
  GetKonStatusResponse,
  UpdateKonGuildConfigBody,
  UpdateKonGuildConfigParams,
  UpdateKonGuildConfigResponse,
  UpdateKonGuildPermissionsBody,
  UpdateKonGuildPermissionsParams,
  UpdateKonGuildPermissionsResponse,
} from "@workspace/api-zod";
import {
  canAccessGuildFeature,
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
  getKonConfigSnapshot,
  listKonIncidents,
  createKonAuditEvent,
  searchKonAuditEvents,
  KonConfigRevisionConflict,
  saveKonConfig,
} from "../lib/kon-store";
import { getKonBotClient, getKonBotStatus } from "../lib/kon-bot";
import { recordDashboardConfigChange } from "../lib/kon-moderation";
import { canUseKonFeature } from "../lib/kon-permissions";
import {
  createMemberNote,
  getKonReport,
  listMemberNotes,
  removeMemberNote,
  searchKonIncidents,
  searchKonReports,
  updateKonReport,
} from "../lib/kon-moderation-store";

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

function auditResponse(row: Awaited<ReturnType<typeof searchKonAuditEvents>>[number]) {
  return {
    id: row.id,
    guildId: row.guildId,
    actorId: row.actorId,
    targetId: row.targetId,
    feature: row.feature,
    action: row.action,
    result: row.result,
    summary: row.summary,
    createdAt: row.createdAt.toISOString(),
  };
}

function reportResponse(
  row: NonNullable<Awaited<ReturnType<typeof getKonReport>>>,
) {
  return {
    id: row.id,
    guildId: row.guildId,
    reporterId: row.reporterId,
    targetId: row.targetId,
    channelId: row.channelId,
    messageId: row.messageId,
    reason: row.reason,
    status: row.status,
    assignedTo: row.assignedTo,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    closedAt: row.closedAt?.toISOString() ?? null,
    closeSummary: row.closeSummary,
  };
}

function memberNoteResponse(
  row: Awaited<ReturnType<typeof listMemberNotes>>[number],
) {
  return {
    id: row.id,
    guildId: row.guildId,
    memberId: row.memberId,
    authorId: row.authorId,
    note: row.note,
    createdAt: row.createdAt.toISOString(),
  };
}

function auditFilters(body: {
  actorId?: string;
  targetId?: string;
  feature?: string;
  action?: string;
  search?: string;
  from?: Date;
  to?: Date;
  limit?: number;
}) {
  return {
    actorId: body.actorId,
    targetId: body.targetId,
    feature: body.feature,
    action: body.action,
    search: body.search,
    from: body.from,
    to: body.to,
    limit: body.limit,
  };
}

function csvCell(value: string | number | null): string {
  return `"${String(value ?? "").replaceAll('"', '""')}"`;
}

router.get("/kon/status", async (req, res): Promise<void> => {
  const status = await getKonBotStatus();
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

router.get("/kon/auth/discord", async (req, res): Promise<void> => {
  const authorizationUrl = await createDiscordAuthorizationUrl(req, res);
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
  const botStatus = await getKonBotStatus();
  res.json(
    GetKonSessionResponse.parse({
      authenticated: Boolean(session),
      user: session?.user ?? null,
      guilds: (session?.guilds ?? []).map((guild) => ({
        ...guild,
        botInGuild: botStatus.guildIds.includes(guild.id),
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
  const session = await canAccessGuildFeature(
    req,
    res,
    params.data.guildId,
    "dashboard.read",
  );
  if (!session) return;

  const guildId = params.data.guildId;
  const config = await getKonConfig(guildId);
  const rows = await listKonIncidents(guildId, 100);
  const since = Date.now() - 24 * 60 * 60 * 1000;
  const recent = rows.filter((row) => row.createdAt.getTime() >= since);
  const botClient = getKonBotClient();
  const botGuild = botClient?.guilds.cache.get(guildId);
  const botStatus = await getKonBotStatus();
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
      botOnline: botStatus.botOnline,
      botInGuild: Boolean(botGuild) || botStatus.guildIds.includes(guildId),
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
  if (!(await canAccessGuildFeature(req, res, params.data.guildId, "settings"))) return;
  const snapshot = await getKonConfigSnapshot(params.data.guildId);
  res.json(
    GetKonGuildConfigResponse.parse({
      guildId: params.data.guildId,
      ...snapshot.config,
      revision: snapshot.revision,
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
  const session = await canAccessGuildFeature(
    req,
    res,
    params.data.guildId,
    "settings",
  );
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
  const { expectedRevision, ...configInput } = body.data;
  const current = await getKonConfigSnapshot(params.data.guildId);
  try {
    await saveKonConfig(
      params.data.guildId,
      {
        ...configInput,
        historyRetentionDays:
          configInput.historyRetentionDays ?? current.config.historyRetentionDays,
        welcome: current.config.welcome,
        featurePermissions: current.config.featurePermissions,
      },
      session.user.id,
      expectedRevision,
    );
  } catch (error) {
    if (error instanceof KonConfigRevisionConflict) {
      res.status(409).json({
        error: "As configurações foram alteradas em outra sessão. Atualize a página e tente novamente.",
        currentRevision: error.currentRevision,
      });
      return;
    }
    throw error;
  }
  await recordDashboardConfigChange(
    params.data.guildId,
    session.user.id,
    "Configurações de segurança atualizadas pelo painel.",
  );
  const saved = await getKonConfigSnapshot(params.data.guildId);
  res.json(
    UpdateKonGuildConfigResponse.parse({
      guildId: params.data.guildId,
      ...saved.config,
      revision: saved.revision,
    }),
  );
});

router.get("/kon/guilds/:guildId/permissions", async (req, res): Promise<void> => {
  const params = GetKonGuildPermissionsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!(await canAccessGuildFeature(req, res, params.data.guildId, "settings"))) return;
  const snapshot = await getKonConfigSnapshot(params.data.guildId);
  res.json(
    GetKonGuildPermissionsResponse.parse({
      guildId: params.data.guildId,
      revision: snapshot.revision,
      permissions: Object.entries(snapshot.config.featurePermissions).map(
        ([feature, roleIds]) => ({ feature, roleIds }),
      ),
    }),
  );
});

router.put("/kon/guilds/:guildId/permissions", async (req, res): Promise<void> => {
  const params = UpdateKonGuildPermissionsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!checkSameOrigin(req, res)) return;
  const session = await canManageGuild(req, res, params.data.guildId);
  if (!session) return;
  const body = UpdateKonGuildPermissionsBody.safeParse(req.body);
  if (!body.success) {
    res.status(400).json({ error: "As permissões enviadas são inválidas." });
    return;
  }

  const guild = getKonBotClient()?.guilds.cache.get(params.data.guildId);
  if (!guild) {
    res.status(409).json({
      error: "Adicione o Kon ao servidor antes de configurar cargos por funcionalidade.",
    });
    return;
  }

  const seenFeatures = new Set<string>();
  for (const permission of body.data.permissions) {
    if (seenFeatures.has(permission.feature)) {
      res.status(400).json({ error: "Cada funcionalidade deve aparecer apenas uma vez." });
      return;
    }
    seenFeatures.add(permission.feature);
    for (const roleId of permission.roleIds) {
      const role = await guild.roles.fetch(roleId).catch(() => null);
      if (!role || role.id === guild.id || role.managed) {
        res.status(400).json({
          error: "Um ou mais cargos não existem ou não podem ser autorizados.",
        });
        return;
      }
    }
  }

  const current = await getKonConfigSnapshot(params.data.guildId);
  const nextPermissions = Object.fromEntries(
    body.data.permissions.map(({ feature, roleIds }) => [feature, roleIds]),
  );
  try {
    await saveKonConfig(
      params.data.guildId,
      { ...current.config, featurePermissions: nextPermissions },
      session.user.id,
      body.data.expectedRevision,
    );
  } catch (error) {
    if (error instanceof KonConfigRevisionConflict) {
      res.status(409).json({
        error: "As permissões foram alteradas em outra sessão. Atualize a página e tente novamente.",
        currentRevision: error.currentRevision,
      });
      return;
    }
    throw error;
  }

  await recordDashboardConfigChange(
    params.data.guildId,
    session.user.id,
    `Permissões de ${seenFeatures.size} funcionalidade(s) atualizadas pelo painel.`,
  );
  const saved = await getKonConfigSnapshot(params.data.guildId);
  res.json(
    UpdateKonGuildPermissionsResponse.parse({
      guildId: params.data.guildId,
      revision: saved.revision,
      permissions: Object.entries(saved.config.featurePermissions).map(
        ([feature, roleIds]) => ({ feature, roleIds }),
      ),
    }),
  );
});

router.post(
  "/kon/guilds/:guildId/permissions/check",
  async (req, res): Promise<void> => {
    const params = CheckKonGuildPermissionParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificador de servidor inválido." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    if (!(await canManageGuild(req, res, params.data.guildId))) return;
    const body = CheckKonGuildPermissionBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Os dados da consulta de permissão são inválidos." });
      return;
    }
    const guild = getKonBotClient()?.guilds.cache.get(params.data.guildId);
    if (!guild) {
      res.status(409).json({ error: "O Kon precisa estar no servidor para verificar cargos." });
      return;
    }
    const member = await guild.members.fetch(body.data.userId).catch(() => null);
    const config = await getKonConfig(params.data.guildId);
    res.json(
      CheckKonGuildPermissionResponse.parse({
        guildId: params.data.guildId,
        userId: body.data.userId,
        feature: body.data.feature,
        allowed: member ? canUseKonFeature(member, config, body.data.feature) : false,
      }),
    );
  },
);

router.get("/kon/guilds/:guildId/channels", async (req, res): Promise<void> => {
  const params = GetKonGuildChannelsParams.safeParse(req.params);
  if (!params.success) {
    res.status(400).json({ error: "Identificador de servidor inválido." });
    return;
  }
  if (!(await canAccessGuildFeature(req, res, params.data.guildId, "logs"))) return;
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

router.post(
  "/kon/guilds/:guildId/audit/search",
  async (req, res): Promise<void> => {
    const params = SearchKonGuildAuditParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificador de servidor inválido." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "logs"))) return;
    const body = SearchKonGuildAuditBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Filtros de auditoria inválidos." });
      return;
    }
    const filters = auditFilters(body.data);
    if (filters.from && Number.isNaN(filters.from.getTime())) {
      res.status(400).json({ error: "A data inicial é inválida." });
      return;
    }
    if (filters.to && Number.isNaN(filters.to.getTime())) {
      res.status(400).json({ error: "A data final é inválida." });
      return;
    }
    if (filters.from && filters.to && filters.from > filters.to) {
      res.status(400).json({ error: "A data inicial deve ser anterior à data final." });
      return;
    }
    const rows = await searchKonAuditEvents(params.data.guildId, filters);
    res.json(SearchKonGuildAuditResponse.parse(rows.map(auditResponse)));
  },
);

router.post(
  "/kon/guilds/:guildId/audit/export",
  async (req, res): Promise<void> => {
    const params = ExportKonGuildAuditParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificador de servidor inválido." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "logs"))) return;
    const body = ExportKonGuildAuditBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Filtros de exportação inválidos." });
      return;
    }
    const filters = auditFilters({ ...body.data, limit: body.data.limit ?? 500 });
    if (filters.from && Number.isNaN(filters.from.getTime())) {
      res.status(400).json({ error: "A data inicial é inválida." });
      return;
    }
    if (filters.to && Number.isNaN(filters.to.getTime())) {
      res.status(400).json({ error: "A data final é inválida." });
      return;
    }
    if (filters.from && filters.to && filters.from > filters.to) {
      res.status(400).json({ error: "A data inicial deve ser anterior à data final." });
      return;
    }
    const rows = await searchKonAuditEvents(params.data.guildId, filters);
    const csv = [
      ["id", "guildId", "actorId", "targetId", "feature", "action", "result", "summary", "createdAt"]
        .map(csvCell)
        .join(","),
      ...rows.map((row) =>
        [
          row.id,
          row.guildId,
          row.actorId,
          row.targetId,
          row.feature,
          row.action,
          row.result,
          row.summary,
          row.createdAt.toISOString(),
        ]
          .map(csvCell)
          .join(","),
      ),
    ].join("\r\n");
    res
      .status(200)
      .type("text/csv")
      .setHeader(
        "Content-Disposition",
        `attachment; filename="kon-audit-${params.data.guildId}.csv"`,
      )
      .send(`\uFEFF${csv}`);
  },
);

router.post(
  "/kon/guilds/:guildId/incidents/search",
  async (req, res): Promise<void> => {
    const params = SearchKonGuildIncidentsParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificador de servidor inválido." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "history.read"))) return;
    const body = SearchKonGuildIncidentsBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Filtros de histórico inválidos." });
      return;
    }
    const from = body.data.from;
    const to = body.data.to;
    if (from && Number.isNaN(from.getTime())) {
      res.status(400).json({ error: "A data inicial é inválida." });
      return;
    }
    if (to && Number.isNaN(to.getTime())) {
      res.status(400).json({ error: "A data final é inválida." });
      return;
    }
    if (from && to && from > to) {
      res.status(400).json({ error: "A data inicial deve ser anterior à data final." });
      return;
    }
    const config = await getKonConfig(params.data.guildId);
    const rows = await searchKonIncidents(params.data.guildId, {
      ...body.data,
      from,
      to,
    });
    res.json(
      SearchKonGuildIncidentsResponse.parse(
        rows.map((row) =>
          incidentResponse(row, config.includeRelevantContentInLogs),
        ),
      ),
    );
  },
);

router.post(
  "/kon/guilds/:guildId/reports/search",
  async (req, res): Promise<void> => {
    const params = SearchKonGuildReportsParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificador de servidor inválido." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "reports.manage"))) return;
    const body = SearchKonGuildReportsBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Filtros de denúncias inválidos." });
      return;
    }
    const rows = await searchKonReports(params.data.guildId, body.data);
    res.json(SearchKonGuildReportsResponse.parse(rows.map(reportResponse)));
  },
);

router.get(
  "/kon/guilds/:guildId/reports/:reportId",
  async (req, res): Promise<void> => {
    const params = GetKonGuildReportParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificadores inválidos." });
      return;
    }
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "reports.manage"))) return;
    const report = await getKonReport(params.data.guildId, params.data.reportId);
    if (!report) {
      res.status(404).json({ error: "Denúncia não encontrada." });
      return;
    }
    res.json(GetKonGuildReportResponse.parse(reportResponse(report)));
  },
);

router.patch(
  "/kon/guilds/:guildId/reports/:reportId",
  async (req, res): Promise<void> => {
    const params = UpdateKonGuildReportParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificadores inválidos." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    const session = await canAccessGuildFeature(
      req,
      res,
      params.data.guildId,
      "reports.manage",
    );
    if (!session) return;
    const body = UpdateKonGuildReportBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Alteração de denúncia inválida." });
      return;
    }
    const current = await getKonReport(params.data.guildId, params.data.reportId);
    if (!current) {
      res.status(404).json({ error: "Denúncia não encontrada." });
      return;
    }
    if (body.data.status === "assigned" && !body.data.assignedTo) {
      res.status(400).json({ error: "Informe o moderador responsável." });
      return;
    }
    if (body.data.status === "closed" && !body.data.closeSummary?.trim()) {
      res.status(400).json({ error: "Informe o resumo de encerramento." });
      return;
    }
    if (body.data.assignedTo) {
      const guild = getKonBotClient()?.guilds.cache.get(params.data.guildId);
      const member = await guild?.members.fetch(body.data.assignedTo).catch(() => null);
      if (!member) {
        res.status(400).json({ error: "O moderador indicado não pertence ao servidor ou o Kon está offline." });
        return;
      }
    }
    const update: {
      status?: string;
      assignedTo?: string | null;
      closedAt?: Date | null;
      closeSummary?: string | null;
    } = {};
    if (body.data.status) {
      update.status = body.data.status;
      if (body.data.status === "closed") {
        update.closedAt = new Date();
        update.closeSummary = body.data.closeSummary!.trim();
      } else if (body.data.status === "open") {
        update.closedAt = null;
        update.closeSummary = null;
      }
    }
    if (body.data.assignedTo !== undefined) {
      update.assignedTo = body.data.assignedTo;
    }
    if (body.data.status === "open" && body.data.assignedTo === undefined) {
      update.assignedTo = null;
    }
    await updateKonReport(params.data.guildId, params.data.reportId, update);
    const updated = await getKonReport(params.data.guildId, params.data.reportId);
    if (!updated) {
      res.status(404).json({ error: "Denúncia não encontrada." });
      return;
    }
    await createKonAuditEvent({
      guildId: params.data.guildId,
      actorId: session.user.id,
      targetId: updated.targetId,
      feature: "reports",
      action: "report_updated",
      summary: `Denúncia #${updated.id} atualizada para ${updated.status}.`,
    });
    res.json(UpdateKonGuildReportResponse.parse(reportResponse(updated)));
  },
);

router.get(
  "/kon/guilds/:guildId/members/:userId/notes",
  async (req, res): Promise<void> => {
    const params = GetKonMemberNotesParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificadores inválidos." });
      return;
    }
    if (!(await canAccessGuildFeature(req, res, params.data.guildId, "notes"))) return;
    const rows = await listMemberNotes(params.data.guildId, params.data.userId);
    res.json(GetKonMemberNotesResponse.parse(rows.map(memberNoteResponse)));
  },
);

router.post(
  "/kon/guilds/:guildId/members/:userId/notes",
  async (req, res): Promise<void> => {
    const params = CreateKonMemberNoteParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificadores inválidos." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    const session = await canAccessGuildFeature(
      req,
      res,
      params.data.guildId,
      "notes",
    );
    if (!session) return;
    const body = CreateKonMemberNoteBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "O texto da nota é inválido." });
      return;
    }
    const guild = getKonBotClient()?.guilds.cache.get(params.data.guildId);
    const member = await guild?.members.fetch(params.data.userId).catch(() => null);
    if (!member) {
      res.status(409).json({ error: "O Kon precisa estar no servidor e o membro precisa estar presente." });
      return;
    }
    const note = await createMemberNote({
      guildId: params.data.guildId,
      memberId: params.data.userId,
      authorId: session.user.id,
      note: body.data.note,
    });
    await createKonAuditEvent({
      guildId: params.data.guildId,
      actorId: session.user.id,
      targetId: params.data.userId,
      feature: "notes",
      action: "note_added",
      summary: `Nota interna #${note.id} adicionada pelo painel.`,
    });
    res.status(201).json(
      CreateKonMemberNoteResponse.parse(memberNoteResponse(note)),
    );
  },
);

router.delete(
  "/kon/guilds/:guildId/notes/:noteId",
  async (req, res): Promise<void> => {
    const params = DeleteKonMemberNoteParams.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ error: "Identificadores inválidos." });
      return;
    }
    if (!checkSameOrigin(req, res)) return;
    const session = await canAccessGuildFeature(
      req,
      res,
      params.data.guildId,
      "notes",
    );
    if (!session) return;
    const body = DeleteKonMemberNoteBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ error: "Informe o motivo da remoção." });
      return;
    }
    const removed = await removeMemberNote(
      params.data.guildId,
      params.data.noteId,
      session.user.id,
      body.data.reason,
    );
    if (!removed) {
      res.status(404).json({ error: "Nota ativa não encontrada." });
      return;
    }
    await createKonAuditEvent({
      guildId: params.data.guildId,
      actorId: session.user.id,
      targetId: null,
      feature: "notes",
      action: "note_removed",
      summary: `Nota interna #${params.data.noteId} removida pelo painel; motivo registrado.`,
    });
    res.sendStatus(204);
  },
);

export default router;
