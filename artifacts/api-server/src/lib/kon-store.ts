import { and, desc, eq, gte, gt, isNull, or } from "drizzle-orm";
import {
  db,
  konGuildSettingsTable,
  konIncidentsTable,
  type InsertKonIncident,
  type KonSecurityConfigData,
} from "@workspace/db";
import { defaultKonSecurityConfig } from "@workspace/db";

export async function getKonConfig(
  guildId: string,
): Promise<KonSecurityConfigData> {
  const [settings] = await db
    .select()
    .from(konGuildSettingsTable)
    .where(eq(konGuildSettingsTable.guildId, guildId))
    .limit(1);

  if (settings) {
    return {
      ...defaultKonSecurityConfig,
      ...settings.config,
      welcome: {
        ...defaultKonSecurityConfig.welcome,
        ...settings.config.welcome,
      },
      links: { ...defaultKonSecurityConfig.links, ...settings.config.links },
      scams: { ...defaultKonSecurityConfig.scams, ...settings.config.scams },
      progression: {
        ...defaultKonSecurityConfig.progression,
        ...settings.config.progression,
      },
    };
  }

  await db
    .insert(konGuildSettingsTable)
    .values({ guildId, config: defaultKonSecurityConfig })
    .onConflictDoNothing();
  return structuredClone(defaultKonSecurityConfig);
}

export async function saveKonConfig(
  guildId: string,
  config: KonSecurityConfigData,
  updatedBy: string,
): Promise<KonSecurityConfigData> {
  await db
    .insert(konGuildSettingsTable)
    .values({ guildId, config, updatedBy })
    .onConflictDoUpdate({
      target: konGuildSettingsTable.guildId,
      set: { config, updatedBy, updatedAt: new Date() },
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
