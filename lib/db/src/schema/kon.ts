import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  serial,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { createInsertSchema } from "drizzle-zod";
import { z } from "zod/v4";

export type KonSecurityConfigData = {
  enabled: boolean;
  logChannelId: string | null;
  moderatorRoleIds: string[];
  exemptChannelIds: string[];
  includeRelevantContentInLogs: boolean;
  featurePermissions: Record<string, string[]>;
  historyRetentionDays: number;
  welcome: {
    enabled: boolean;
    channelId: string | null;
    message: string;
    gifUrl: string | null;
  };
  links: {
    enabled: boolean;
    authorizedRoleIds: string[];
    trustedDomains: string[];
  };
  scams: {
    enabled: boolean;
    lowRiskAction: "monitor" | "log";
    mediumRiskAction: "monitor" | "delete_warn" | "delete_timeout";
    highRiskAction: "delete_warn" | "delete_timeout";
    mediumTimeoutMinutes: number;
    highTimeoutMinutes: number;
  };
  blockedWords: string[];
  wordFilterEnabled: boolean;
  emojiLimitEnabled: boolean;
  maxEmojis: number;
  progression: {
    warningExpirationDays: number;
    timeoutMinutes: number[];
  };
};

export type KonWebGuildAccess = {
  id: string;
  name: string;
  iconUrl: string | null;
  owner: boolean;
  canManage: boolean;
};

export const defaultKonSecurityConfig: KonSecurityConfigData = {
  enabled: true,
  logChannelId: null,
  moderatorRoleIds: [],
  exemptChannelIds: [],
  includeRelevantContentInLogs: false,
  featurePermissions: {},
  historyRetentionDays: 365,
  welcome: {
    enabled: false,
    channelId: null,
    message: "Bem-vindo(a), {user}, ao {server}! Você é nosso membro número {members}.",
    gifUrl: null,
  },
  links: {
    enabled: true,
    authorizedRoleIds: [],
    trustedDomains: [],
  },
  scams: {
    enabled: true,
    lowRiskAction: "monitor",
    mediumRiskAction: "delete_warn",
    highRiskAction: "delete_timeout",
    mediumTimeoutMinutes: 10,
    highTimeoutMinutes: 60,
  },
  blockedWords: [],
  wordFilterEnabled: false,
  emojiLimitEnabled: false,
  maxEmojis: 5,
  progression: {
    warningExpirationDays: 30,
    timeoutMinutes: [0, 5, 15, 60, 240],
  },
};

export const konGuildSettingsTable = pgTable("kon_guild_settings", {
  guildId: text("guild_id").primaryKey(),
  config: jsonb("config").$type<KonSecurityConfigData>().notNull(),
  revision: integer("revision").notNull().default(1),
  updatedBy: text("updated_by"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const konAuditEventsTable = pgTable(
  "kon_audit_events",
  {
    id: serial("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    actorId: text("actor_id").notNull(),
    targetId: text("target_id"),
    feature: text("feature").notNull(),
    action: text("action").notNull(),
    result: text("result").notNull().default("success"),
    summary: text("summary").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    index("kon_audit_guild_created_idx").on(table.guildId, table.createdAt),
    index("kon_audit_guild_actor_idx").on(table.guildId, table.actorId),
    index("kon_audit_guild_target_idx").on(table.guildId, table.targetId),
  ],
);

export const konBotServiceStatusTable = pgTable("kon_bot_service_status", {
  serviceId: text("service_id").primaryKey(),
  status: text("status").notNull(),
  botId: text("bot_id"),
  botName: text("bot_name"),
  guildIds: jsonb("guild_ids").$type<string[]>().notNull(),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  lastErrorCode: text("last_error_code"),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const konMemberNotesTable = pgTable(
  "kon_member_notes",
  {
    id: serial("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    memberId: text("member_id").notNull(),
    authorId: text("author_id").notNull(),
    note: text("note").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    removedAt: timestamp("removed_at", { withTimezone: true }),
    removedBy: text("removed_by"),
    removeReason: text("remove_reason"),
  },
  (table) => [
    index("kon_member_notes_guild_member_created_idx").on(
      table.guildId,
      table.memberId,
      table.createdAt,
    ),
  ],
);

export const konReportsTable = pgTable(
  "kon_reports",
  {
    id: serial("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    reporterId: text("reporter_id").notNull(),
    targetId: text("target_id"),
    channelId: text("channel_id"),
    messageId: text("message_id"),
    reason: text("reason").notNull(),
    status: text("status").notNull().default("open"),
    assignedTo: text("assigned_to"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    closedAt: timestamp("closed_at", { withTimezone: true }),
    closeSummary: text("close_summary"),
  },
  (table) => [
    index("kon_reports_guild_status_created_idx").on(
      table.guildId,
      table.status,
      table.createdAt,
    ),
    index("kon_reports_guild_target_idx").on(table.guildId, table.targetId),
  ],
);

export const konScheduledActionsTable = pgTable(
  "kon_scheduled_actions",
  {
    id: serial("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    kind: text("kind").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    runAt: timestamp("run_at", { withTimezone: true }).notNull(),
    status: text("status").notNull().default("pending"),
    attempts: integer("attempts").notNull().default(0),
    createdBy: text("created_by"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    lastError: text("last_error"),
  },
  (table) => [
    index("kon_scheduled_actions_due_idx").on(table.status, table.runAt),
    index("kon_scheduled_actions_guild_idx").on(table.guildId, table.createdAt),
  ],
);

export const konChannelLocksTable = pgTable(
  "kon_channel_locks",
  {
    guildId: text("guild_id").notNull(),
    channelId: text("channel_id").notNull(),
    originalSendMessages: text("original_send_messages").notNull(),
    lockedBy: text("locked_by").notNull(),
    lockedAt: timestamp("locked_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    primaryKey({
      name: "kon_channel_locks_pk",
      columns: [table.guildId, table.channelId],
    }),
  ],
);

export const konWebSessionsTable = pgTable(
  "kon_web_sessions",
  {
    sessionId: text("session_id").primaryKey(),
    userId: text("user_id").notNull(),
    username: text("username").notNull(),
    avatarUrl: text("avatar_url"),
    guilds: jsonb("guilds").$type<KonWebGuildAccess[]>().notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [index("kon_web_sessions_expires_idx").on(table.expiresAt)],
);

export const konIncidentsTable = pgTable(
  "kon_incidents",
  {
    id: serial("id").primaryKey(),
    guildId: text("guild_id").notNull(),
    userId: text("user_id").notNull(),
    rule: text("rule").notNull(),
    action: text("action").notNull(),
    severity: text("severity").notNull(),
    summary: text("summary").notNull(),
    messageId: text("message_id"),
    channelId: text("channel_id"),
    moderatorId: text("moderator_id"),
    isWarning: boolean("is_warning").notNull().default(false),
    clearedAt: timestamp("cleared_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    contentExcerpt: text("content_excerpt"),
  },
  (table) => [
    index("kon_incidents_guild_created_idx").on(
      table.guildId,
      table.createdAt,
    ),
    index("kon_incidents_user_rule_created_idx").on(
      table.guildId,
      table.userId,
      table.rule,
      table.createdAt,
    ),
  ],
);

export const insertKonIncidentSchema = createInsertSchema(
  konIncidentsTable,
).omit({ id: true, createdAt: true });
export type InsertKonIncident = z.infer<typeof insertKonIncidentSchema>;
export type KonIncidentRow = typeof konIncidentsTable.$inferSelect;
export type KonGuildSettingsRow = typeof konGuildSettingsTable.$inferSelect;
export type KonAuditEventRow = typeof konAuditEventsTable.$inferSelect;
export type KonBotServiceStatusRow = typeof konBotServiceStatusTable.$inferSelect;
