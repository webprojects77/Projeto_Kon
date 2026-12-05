import {
  and,
  asc,
  count,
  desc,
  eq,
  gte,
  ilike,
  isNotNull,
  isNull,
  inArray,
  lt,
  lte,
} from "drizzle-orm";
import {
  db,
  konChannelLocksTable,
  konIncidentsTable,
  konMemberNotesTable,
  konReportsTable,
  konScheduledActionsTable,
} from "@workspace/db";

export async function createMemberNote(input: {
  guildId: string;
  memberId: string;
  authorId: string;
  note: string;
}) {
  const [row] = await db
    .insert(konMemberNotesTable)
    .values({
      ...input,
      note: input.note.trim().slice(0, 1000),
    })
    .returning();
  return row;
}

export async function listMemberNotes(guildId: string, memberId: string) {
  return db
    .select()
    .from(konMemberNotesTable)
    .where(
      and(
        eq(konMemberNotesTable.guildId, guildId),
        eq(konMemberNotesTable.memberId, memberId),
        isNull(konMemberNotesTable.removedAt),
      ),
    )
    .orderBy(desc(konMemberNotesTable.createdAt))
    .limit(50);
}

export async function removeMemberNote(
  guildId: string,
  noteId: number,
  moderatorId: string,
  reason: string,
): Promise<boolean> {
  const removed = await db
    .update(konMemberNotesTable)
    .set({
      note: "[removida]",
      removedAt: new Date(),
      removedBy: moderatorId,
      removeReason: reason.slice(0, 500),
    })
    .where(
      and(
        eq(konMemberNotesTable.guildId, guildId),
        eq(konMemberNotesTable.id, noteId),
        isNull(konMemberNotesTable.removedAt),
      ),
    )
    .returning({ id: konMemberNotesTable.id });
  return removed.length > 0;
}

export async function createKonReport(input: {
  guildId: string;
  reporterId: string;
  targetId: string | null;
  channelId: string | null;
  messageId: string | null;
  reason: string;
}) {
  const [row] = await db
    .insert(konReportsTable)
    .values({ ...input, reason: input.reason.trim().slice(0, 1500) })
    .returning();
  return row;
}

export async function listKonReports(
  guildId: string,
  status?: string,
  limit = 50,
) {
  const conditions = [eq(konReportsTable.guildId, guildId)];
  if (status) conditions.push(eq(konReportsTable.status, status));
  return db
    .select()
    .from(konReportsTable)
    .where(and(...conditions))
    .orderBy(desc(konReportsTable.createdAt))
    .limit(Math.min(Math.max(limit, 1), 100));
}

export async function searchKonReports(
  guildId: string,
  filters: {
    status?: string;
    targetId?: string;
    assignedTo?: string;
    search?: string;
    limit?: number;
  } = {},
) {
  const conditions = [eq(konReportsTable.guildId, guildId)];
  if (filters.status) conditions.push(eq(konReportsTable.status, filters.status));
  if (filters.targetId) conditions.push(eq(konReportsTable.targetId, filters.targetId));
  if (filters.assignedTo) conditions.push(eq(konReportsTable.assignedTo, filters.assignedTo));
  if (filters.search?.trim()) {
    conditions.push(ilike(konReportsTable.reason, `%${filters.search.trim().slice(0, 100)}%`));
  }
  return db
    .select()
    .from(konReportsTable)
    .where(and(...conditions))
    .orderBy(desc(konReportsTable.createdAt))
    .limit(Math.min(Math.max(filters.limit ?? 50, 1), 100));
}

export async function getKonReport(guildId: string, reportId: number) {
  const [row] = await db
    .select()
    .from(konReportsTable)
    .where(
      and(
        eq(konReportsTable.guildId, guildId),
        eq(konReportsTable.id, reportId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function updateKonReport(
  guildId: string,
  reportId: number,
  update: {
    status?: string;
    assignedTo?: string | null;
    closedAt?: Date | null;
    closeSummary?: string | null;
  },
): Promise<boolean> {
  const rows = await db
    .update(konReportsTable)
    .set({ ...update, updatedAt: new Date() })
    .where(
      and(
        eq(konReportsTable.guildId, guildId),
        eq(konReportsTable.id, reportId),
      ),
    )
    .returning({ id: konReportsTable.id });
  return rows.length > 0;
}

export async function searchKonIncidents(
  guildId: string,
  filters: {
    userId?: string;
    rule?: string;
    severity?: string;
    search?: string;
    from?: Date;
    to?: Date;
    limit?: number;
  } = {},
) {
  const conditions = [eq(konIncidentsTable.guildId, guildId)];
  if (filters.userId) conditions.push(eq(konIncidentsTable.userId, filters.userId));
  if (filters.rule) conditions.push(eq(konIncidentsTable.rule, filters.rule));
  if (filters.severity) conditions.push(eq(konIncidentsTable.severity, filters.severity));
  if (filters.search?.trim()) {
    conditions.push(ilike(konIncidentsTable.summary, `%${filters.search.trim().slice(0, 100)}%`));
  }
  if (filters.from) conditions.push(gte(konIncidentsTable.createdAt, filters.from));
  if (filters.to) conditions.push(lte(konIncidentsTable.createdAt, filters.to));
  return db
    .select()
    .from(konIncidentsTable)
    .where(and(...conditions))
    .orderBy(desc(konIncidentsTable.createdAt))
    .limit(Math.min(Math.max(filters.limit ?? 100, 1), 500));
}

export async function updateKonIncidentSummary(
  guildId: string,
  caseId: number,
  summary: string,
): Promise<boolean> {
  const rows = await db
    .update(konIncidentsTable)
    .set({ summary: summary.trim().slice(0, 1000) })
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.id, caseId),
      ),
    )
    .returning({ id: konIncidentsTable.id });
  return rows.length > 0;
}

export async function removeWarningById(
  guildId: string,
  caseId: number,
): Promise<boolean> {
  const rows = await db
    .update(konIncidentsTable)
    .set({ clearedAt: new Date() })
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.id, caseId),
        eq(konIncidentsTable.isWarning, true),
        isNull(konIncidentsTable.clearedAt),
      ),
    )
    .returning({ id: konIncidentsTable.id });
  return rows.length > 0;
}

export async function pruneMemberHistory(
  guildId: string,
  retentionDays: number,
  userId?: string,
): Promise<number> {
  const cutoff = new Date(Date.now() - retentionDays * 86_400_000);
  const conditions = [
    eq(konIncidentsTable.guildId, guildId),
    lt(konIncidentsTable.createdAt, cutoff),
  ];
  if (userId) conditions.push(eq(konIncidentsTable.userId, userId));
  const removed = await db
    .delete(konIncidentsTable)
    .where(and(...conditions))
    .returning({ id: konIncidentsTable.id });
  return removed.length;
}

export async function getModeratorStats(guildId: string, days = 30) {
  const since = new Date(Date.now() - Math.min(Math.max(days, 1), 365) * 86_400_000);
  return db
    .select({
      moderatorId: konIncidentsTable.moderatorId,
      actionCount: count(),
    })
    .from(konIncidentsTable)
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        isNotNull(konIncidentsTable.moderatorId),
        gte(konIncidentsTable.createdAt, since),
      ),
    )
    .groupBy(konIncidentsTable.moderatorId)
    .orderBy(desc(count()));
}

export async function getKonIncidentById(guildId: string, caseId: number) {
  const [row] = await db
    .select()
    .from(konIncidentsTable)
    .where(
      and(
        eq(konIncidentsTable.guildId, guildId),
        eq(konIncidentsTable.id, caseId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function getKonChannelLock(guildId: string, channelId: string) {
  const [row] = await db
    .select()
    .from(konChannelLocksTable)
    .where(
      and(
        eq(konChannelLocksTable.guildId, guildId),
        eq(konChannelLocksTable.channelId, channelId),
      ),
    )
    .limit(1);
  return row ?? null;
}

export async function saveKonChannelLock(input: {
  guildId: string;
  channelId: string;
  originalSendMessages: "allow" | "deny" | "neutral";
  lockedBy: string;
}): Promise<void> {
  await db
    .insert(konChannelLocksTable)
    .values(input)
    .onConflictDoNothing();
}

export async function removeKonChannelLock(
  guildId: string,
  channelId: string,
): Promise<void> {
  await db
    .delete(konChannelLocksTable)
    .where(
      and(
        eq(konChannelLocksTable.guildId, guildId),
        eq(konChannelLocksTable.channelId, channelId),
      ),
    );
}

export async function createScheduledKonAction(input: {
  guildId: string;
  kind: string;
  payload: Record<string, unknown>;
  runAt: Date;
  createdBy: string;
}) {
  const [row] = await db
    .insert(konScheduledActionsTable)
    .values({
      guildId: input.guildId,
      kind: input.kind,
      payload: input.payload,
      runAt: input.runAt,
      createdBy: input.createdBy,
    })
    .returning();
  return row;
}

export async function claimDueKonActions(limit = 25) {
  const now = new Date();
  return db.transaction(async (tx) => {
    const due = await tx
      .select()
      .from(konScheduledActionsTable)
      .where(
        and(
          eq(konScheduledActionsTable.status, "pending"),
          lte(konScheduledActionsTable.runAt, now),
        ),
      )
      .orderBy(asc(konScheduledActionsTable.runAt))
      .limit(Math.min(Math.max(limit, 1), 100))
      .for("update", { skipLocked: true });
    if (!due.length) return [];
    const claimed = await tx
      .update(konScheduledActionsTable)
      .set({ status: "processing", updatedAt: now })
      .where(inArray(konScheduledActionsTable.id, due.map((row) => row.id)))
      .returning();
    return claimed;
  });
}

export async function recoverStaleKonActions(): Promise<void> {
  const cutoff = new Date(Date.now() - 5 * 60_000);
  await db
    .update(konScheduledActionsTable)
    .set({ status: "pending", runAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(konScheduledActionsTable.status, "processing"),
        lt(konScheduledActionsTable.updatedAt, cutoff),
      ),
    );
}

export async function finishKonScheduledAction(id: number): Promise<void> {
  await db
    .update(konScheduledActionsTable)
    .set({ status: "done", completedAt: new Date(), lastError: null })
    .where(eq(konScheduledActionsTable.id, id));
}

export async function cancelKonScheduledAction(
  id: number,
  reason: string,
): Promise<void> {
  await db
    .update(konScheduledActionsTable)
    .set({
      status: "cancelled",
      completedAt: new Date(),
      lastError: reason.slice(0, 300),
    })
    .where(eq(konScheduledActionsTable.id, id));
}

export async function failKonScheduledAction(
  id: number,
  attempts: number,
  errorSummary: string,
): Promise<void> {
  const terminal = attempts >= 5;
  await db
    .update(konScheduledActionsTable)
    .set({
      status: terminal ? "failed" : "pending",
      attempts,
      runAt: terminal ? new Date() : new Date(Date.now() + 60_000 * attempts),
      lastError: errorSummary.slice(0, 300),
    })
    .where(eq(konScheduledActionsTable.id, id));
}
