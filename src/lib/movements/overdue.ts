/**
 * One definition of "overdue" for a movement.
 *
 * The rule already existed, copy-pasted, in owner-overview.ts, tenant-notices.ts and
 * tenant-wide-notices.ts: a movement is overdue when it is IN_PROGRESS and its expected return is
 * older than the tenant's LATE_RETURN_TOLERANCE_MINUTES grace period. The gate queue and the
 * dispatch overdue filter need the same rule, so it lives here once instead of four times.
 *
 * Pure and dependency-free, so callers keep owning the governance-setting lookup and the query.
 */

export function overdueCutoff(now: Date, lateReturnToleranceMinutes: number): Date {
  return new Date(now.getTime() - lateReturnToleranceMinutes * 60_000);
}

/** Prisma `where` fragment for the overdue set. Compose it with `tenantWhere`. */
export function overdueMovementFilter(cutoff: Date): { status: "IN_PROGRESS"; expectedReturnAt: { lt: Date } } {
  return { status: "IN_PROGRESS", expectedReturnAt: { lt: cutoff } };
}

/**
 * Whether one already-loaded movement is overdue. A movement with no expected return time can
 * never be overdue — there is nothing to be late against.
 */
export function isMovementOverdue(
  movement: { status: string; expectedReturnAt: Date | null },
  cutoff: Date,
): boolean {
  if (movement.status !== "IN_PROGRESS" || movement.expectedReturnAt === null) return false;
  return movement.expectedReturnAt.getTime() < cutoff.getTime();
}

/** Whole minutes a movement is past its grace period, or null when it is not overdue. */
export function overdueByMinutes(
  movement: { status: string; expectedReturnAt: Date | null },
  cutoff: Date,
): number | null {
  if (!isMovementOverdue(movement, cutoff)) return null;
  return Math.floor((cutoff.getTime() - movement.expectedReturnAt!.getTime()) / 60_000);
}
