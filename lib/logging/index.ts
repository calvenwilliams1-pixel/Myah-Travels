import { db } from "@/lib/db";
import { activityLog } from "@/drizzle/schema";
import { desc, eq, and, gte, lte, like, sql } from "drizzle-orm";

// ============================================
// ACTIVITY LOGGING UTILITIES
// ============================================

export interface LogActivityInput {
  userId?: number | null;
  actionType: string;
  entityType: string;
  entityId?: number | null;
  details?: string | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

/**
 * Who did it + from which surface, for writers that log through
 * the shared lib layer (Risky fix #47). Optional everywhere:
 * internal helpers and tests that pass no actor write no row, so
 * composed operations log once at their outer edge.
 */
export interface ActivityActor {
  userId: number;
  via: "m" | "desktop";
}

/**
 * Log one activity row for a lib-layer writer (Risky fix #47).
 * No actor = no row, so composed operations log once at their
 * outer edge. Details are the JSON shape format.ts renders:
 * {via, label} for creates/deletes/transitions, {via, changes}
 * (field-name keys only, never values) for updates.
 */
export async function logActorActivity(
  actor: ActivityActor | undefined,
  actionType: string,
  entityType: string,
  entityId: number,
  detail: { label?: string | null; changes?: string[] } = {}
): Promise<void> {
  if (!actor) return;
  await logActivity({
    userId: actor.userId,
    actionType,
    entityType,
    entityId,
    details: JSON.stringify({
      via: actor.via,
      ...(detail.label ? { label: detail.label } : {}),
      ...(detail.changes && detail.changes.length > 0
        ? { changes: detail.changes }
        : {}),
    }),
  });
}

/**
 * Field names whose incoming value differs from the stored row
 * (undefined = not sent, never a change). Drives diff-only
 * update logging: a no-op save writes no activity row.
 */
export function changedFieldKeys(
  data: Record<string, unknown>,
  current: Record<string, unknown>
): string[] {
  return Object.keys(data).filter(
    (key) => data[key] !== undefined && data[key] !== current[key]
  );
}

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];

/**
 * Transactional twin of logActorActivity for /api/m composites
 * that write inside withIdempotency's transaction (Risky fix
 * #47): the row lands atomically with the write it describes,
 * and an idempotent replay never re-logs. Same details shape.
 */
export function logTxActivity(
  tx: Tx,
  actor: ActivityActor | undefined,
  actionType: string,
  entityType: string,
  entityId: number,
  detail: { label?: string | null; changes?: string[] } = {}
): void {
  if (!actor) return;
  tx.insert(activityLog)
    .values({
      userId: actor.userId,
      actionType,
      entityType,
      entityId,
      details: JSON.stringify({
        via: actor.via,
        ...(detail.label ? { label: detail.label } : {}),
        ...(detail.changes && detail.changes.length > 0
          ? { changes: detail.changes }
          : {}),
      }),
    })
    .run();
}

export async function logActivity(input: LogActivityInput): Promise<void> {
  try {
    await db.insert(activityLog).values({
      userId: input.userId ?? null,
      actionType: input.actionType,
      entityType: input.entityType,
      entityId: input.entityId ?? null,
      details: input.details ?? null,
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
    });
  } catch (error) {
    console.error("Failed to log activity:", error);
  }
}

export async function getRecentActivity(limit = 50) {
  try {
    return await db
      .select()
      .from(activityLog)
      .orderBy(desc(activityLog.createdAt))
      .limit(limit);
  } catch (error) {
    console.error("Failed to fetch activity:", error);
    return [];
  }
}

export async function getActivityByEntity(
  entityType: string,
  entityId: number
) {
  try {
    return await db
      .select()
      .from(activityLog)
      .where(
        and(
          eq(activityLog.entityType, entityType),
          eq(activityLog.entityId, entityId)
        )
      )
      .orderBy(desc(activityLog.createdAt));
  } catch (error) {
    console.error("Failed to fetch entity activity:", error);
    return [];
  }
}

export async function getActivityByUser(userId: number) {
  try {
    return await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.userId, userId))
      .orderBy(desc(activityLog.createdAt));
  } catch (error) {
    console.error("Failed to fetch user activity:", error);
    return [];
  }
}

export async function getActivityByDateRange(
  startDate: string,
  endDate: string
) {
  try {
    return await db
      .select()
      .from(activityLog)
      .where(
        and(
          gte(activityLog.createdAt, startDate),
          lte(activityLog.createdAt, endDate)
        )
      )
      .orderBy(desc(activityLog.createdAt));
  } catch (error) {
    console.error("Failed to fetch activity by date:", error);
    return [];
  }
}

export async function getActivityByAction(actionType: string) {
  try {
    return await db
      .select()
      .from(activityLog)
      .where(eq(activityLog.actionType, actionType))
      .orderBy(desc(activityLog.createdAt));
  } catch (error) {
    console.error("Failed to fetch activity by action:", error);
    return [];
  }
}

export async function searchActivity(query: string) {
  try {
    return await db
      .select()
      .from(activityLog)
      .where(like(activityLog.details, `%${query}%`))
      .orderBy(desc(activityLog.createdAt))
      .limit(100);
  } catch (error) {
    console.error("Failed to search activity:", error);
    return [];
  }
}

export async function cleanupOldActivity(
  daysToKeep = 365,
  options?: { dryRun?: boolean }
) {
  try {
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - daysToKeep);
    const cutoffIso = cutoffDate.toISOString();

    if (options?.dryRun) {
      const rows = await db
        .select({ count: sql<number>`count(*)` })
        .from(activityLog)
        .where(lte(activityLog.createdAt, cutoffIso));
      return {
        success: true,
        deletedBefore: cutoffIso,
        count: rows[0]?.count ?? 0,
        dryRun: true,
      };
    }

    const result = await db
      .delete(activityLog)
      .where(lte(activityLog.createdAt, cutoffIso));

    return { success: true, deletedBefore: cutoffIso, count: result.changes ?? 0 };
  } catch (error) {
    console.error("Failed to cleanup activity:", error);
    return { success: false, error: String(error) };
  }
}

export async function countActivity(): Promise<number> {
  try {
    const result = await db
      .select({ count: sql<number>`count(*)` })
      .from(activityLog);
    return result[0]?.count ?? 0;
  } catch (error) {
    console.error("Failed to count activity:", error);
    return 0;
  }
}
