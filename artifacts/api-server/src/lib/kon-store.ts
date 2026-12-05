import { and, desc, eq, gte, gt, ilike, isNull, lte, or, sql } from "drizzle-orm";
import {
  db,
  konAuditEventsTable,
  konBotServiceStatusTable,
  konGuildSettingsTable,
  konIncidentsTable,
  type InsertKonIncident,
  type KonBotServiceStatusRow,
  type KonSecurityConfigData,
} from "@workspace/db";
import { defaultKonSecurityConfig } from "@workspace/db";

export type KonConfigSnapshot = {
  config: KonSecurityConfigData;
  revision: number;
};

export class KonConfigRevisionConflict extends Error {
  constructor(public readonly currentRevision: number) {
    super("The Kon configuration changed since it was loaded.");
    this.name = "KonConfigRevisionConflict";
  }
}

function normalizeConfig(config: KonSecurityConfigData): KonSecurityConfigData {
  return {
    ...defaultKonSecurityConfig,
    ...config,
    welcome: {
      ...defaultKonSecurityConfig.welcome,
      ...config.welcome,
    },
    links: { ...defaultKonSecurityConfig.links, ...config.links },
    scams: { ...defaultKonSecurityConfig.scams, ...config.scams },
    progression: {
      ...defaultKonSecurityConfig.progression,
      ...config.progression,
    },
    featurePermissions: config.featurePermissions ?? {},
  };
}

export async function getKonConfigSnapshot(
  guildId: string,
): Promise<KonConfigSnapshot> {
  const [settings] = await db
    .select()
    .from(konGuildSettingsTable)
    .where(eq(konGuildSettingsTable.guildId, guildId))
    .limit(1);

  if (settings) {
    return { config: normalizeConfig(settings.config), revision: settings.revision };
  }

  await db
    .insert(konGuildSettingsTable)
    .values({ guildId, config: defaultKonSecurityConfig })
    .onConflictDoNothing();
  const [created] = await db
    .select()
    .from(konGuildSettingsTable)
    .where(eq(konGuildSettingsTable.guildId, guildId))
    .limit(1);
  if (!created) throw new Error("Could not initialize Kon settings for this server.");
  return { config: normalizeConfig(created.config), revision: created.revision };
}

export async function getKonConfig(
  guildId: string,
): Promise<KonSecurityConfigData> {
  return (await getKonConfigSnapshot(guildId)).config;
}

export async function saveKonConfig(
  guildId: string,
  config: KonSecurityConfigData,
  updatedBy: string,
  expectedRevision?: number,
): Promise<KonSecurityConfigData> {
  if (expectedRevision !== undefined) {
    const updated = await db
      .update(konGuildSettingsTable)
      .set({
        config,
        updatedBy,
        updatedAt: new Date(),
        revision: expectedRevision + 1,
      })
      .where(
        and(
          eq(konGuildSettingsTable.guildId, guildId),
          eq(konGuildSettingsTable.revision, expectedRevision),
        ),
      )
      .returning({ guildId: konGuildSettingsTable.guildId });
    if (updated.length === 0) {
      const current = await getKonConfigSnapshot(guildId);
      throw new KonConfigRevisionConflict(current.revision);
    }
    return config;
  }

  await db
    .insert(konGuildSettingsTable)
    .values({ guildId, config, updatedBy })
    .onConflictDoUpdate({
      target: konGuildSettingsTable.guildId,
      set: {
        config,
        updatedBy,
        updatedAt: new Date(),
        revision: sql`${konGuildSettingsTable.revision} + 1`,
      },
    });
  return config;
}

export async function createKonIncident(
  incident: InsertKonIncident,
): Promise<number> {
  const [created] = await db
    .insert(konIncidentsTable)
    .values(incident)
    .returning({ id: konIncidentsTable.id });
  return created.id;
}

export async function createKonAuditEvent(event: {
  guildId: string;
  actorId: string;
  targetId?: string | null;
  feature: string;
  action: string;
  result?: string;
  summary: string;
}): Promise<number> {
  const [created] = await db
    .insert(konAuditEventsTable)
    .values({
      guildId: event.guildId,
      actorId: event.actorId,
      targetId: event.targetId ?? null,
      feature: event.feature,
      action: event.action,
      result: event.result ?? "success",
      summary: event.summary.slice(0, 1000),
    })
    .returning({ id: konAuditEventsTable.id });
  return created.id;
}

export async function listKonAuditEvents(
  guildId: string,
  limit = 100,
): Promise<(typeof konAuditEventsTable.$inferSelect)[]> {
  return db
    .select()
    .from(konAuditEventsTable)
    .where(eq(konAuditEventsTable.guildId, guildId))
    .orderBy(desc(konAuditEventsTable.createdAt))
    .limit(Math.min(Math.max(limit, 1), 500));
}

export async function searchKonAuditEvents(
  guildId: string,
  filters: {
    actorId?: string;
    targetId?: string;
    feature?: string;
    action?: string;
    search?: string;
    from?: Date;
    to?: Date;
    limit?: number;
  } = {},
): Promise<(typeof konAuditEventsTable.$inferSelect)[]> {
  const conditions = [eq(konAuditEventsTable.guildId, guildId)];
  if (filters.actorId) conditions.push(eq(konAuditEventsTable.actorId, filters.actorId));
  if (filters.targetId) conditions.push(eq(konAuditEventsTable.targetId, filters.targetId));
  if (filters.feature) conditions.push(eq(konAuditEventsTable.feature, filters.feature));
  if (filters.action) conditions.push(eq(konAuditEventsTable.action, filters.action));
  if (filters.search?.trim()) {
    conditions.push(
      ilike(konAuditEventsTable.summary, `%${filters.search.trim().slice(0, 100)}%`),
    );
  }
  if (filters.from) conditions.push(gte(konAuditEventsTable.createdAt, filters.from));
  if (filters.to) conditions.push(lte(konAuditEventsTable.createdAt, filters.to));
  return db
    .select()
    .from(konAuditEventsTable)
    .where(and(...conditions))
    .orderBy(desc(konAuditEventsTable.createdAt))
    .limit(Math.min(Math.max(filters.limit ?? 100, 1), 500));
}

export async function saveKonBotServiceStatus(status: {
  status: string;
  botId: string | null;
  botName: string | null;
  guildIds: string[];
  lastErrorCode?: string | null;
}): Promise<void> {
  const now = new Date();
  await db
    .insert(konBotServiceStatusTable)
    .values({
      serviceId: "kon-bot",
      status: status.status,
      botId: status.botId,
      botName: status.botName,
      guildIds: status.guildIds,
      lastSeenAt: now,
      lastErrorCode: status.lastErrorCode ?? null,
    })
    .onConflictDoUpdate({
      target: konBotServiceStatusTable.serviceId,
      set: {
        status: status.status,
        botId: status.botId,
        botName: status.botName,
        guildIds: status.guildIds,
        lastSeenAt: now,
        lastErrorCode: status.lastErrorCode ?? null,
        updatedAt: now,
      },
    });
}

export async function getKonBotServiceStatus(): Promise<KonBotServiceStatusRow | null> {
  const [status] = await db
    .select()
    .from(konBotServiceStatusTable)
    .where(eq(konBotServiceStatusTable.serviceId, "kon-bot"))
    .limit(1);
  return status ?? null;
}

export async function listKonIncidents(
  guildId: string,
  limit = 50,
): Promise<(typeof konIncidentsTable.$inferSelect)[]> {
  return db
    .select()
    .from(konIncidentsTable)
    .where(eq(konIncidentsTable.guildId, guildId))
    .orderBy(desc(konIncidentsTable.createdAt))
    .limit(limit);
}

export async function countActiveWarnings(
  guildId: string,
  userId?: string,
): Promise<number> {
  const now = new Date();
  const conditions = [
    eq(konIncidentsTable.guildId, guildId),
    eq(konIncidentsTable.isWarning, true),
    isNull(konIncidentsTable.clearedAt),
    or(isNull(konIncidentsTable.expiresAt), gt(konIncidentsTable.expiresAt, now)),
  ];
  if (userId) conditions.push(eq(konIncidentsTable.userId, userId));
  const rows = await db
    .select({ id: konIncidentsTable.id })
    .from(konIncidentsTable)
    .where(and(...conditions));
  return rows.length;
}

export async function countWarningsForRule(
  guildId: string,
  userId: string,
  rule: string,
  expirationDays: number,
): Promise<number> {
  const cutoff = new Date(Date.now() - expirationDays * 24 * 60 * 60 * 1000);
  const rows = await db
    .select({ id: konIncidentsTable.id })
    .from(konIncidentsTable)
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.userId, userId),
        eq(konIncidentsTable.rule, rule),
        eq(konIncidentsTable.isWarning, true),
        isNull(konIncidentsTable.clearedAt),
        gte(konIncidentsTable.createdAt, cutoff),
      ),
    );
  return rows.length;
}

export async function listMemberWarnings(
  guildId: string,
  userId: string,
): Promise<(typeof konIncidentsTable.$inferSelect)[]> {
  const now = new Date();
  return db
    .select()
    .from(konIncidentsTable)
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.userId, userId),
        eq(konIncidentsTable.isWarning, true),
        isNull(konIncidentsTable.clearedAt),
        or(isNull(konIncidentsTable.expiresAt), gt(konIncidentsTable.expiresAt, now)),
      ),
    )
    .orderBy(desc(konIncidentsTable.createdAt))
    .limit(50);
}

export async function clearMemberWarnings(
  guildId: string,
  userId: string,
): Promise<number> {
  const now = new Date();
  const cleared = await db
    .update(konIncidentsTable)
    .set({ clearedAt: now })
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.userId, userId),
        eq(konIncidentsTable.isWarning, true),
        isNull(konIncidentsTable.clearedAt),
      ),
    )
    .returning({ id: konIncidentsTable.id });
  return cleared.length;
}

export async function countRecentScamIncidents(
  guildId: string,
  userId: string,
): Promise<number> {
  const cutoff = new Date(Date.now() - 30 * 60 * 1000);
  const rows = await db
    .select({ id: konIncidentsTable.id })
    .from(konIncidentsTable)
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.userId, userId),
        eq(konIncidentsTable.rule, "scam"),
        gte(konIncidentsTable.createdAt, cutoff),
      ),
    );
  return rows.length;
}
