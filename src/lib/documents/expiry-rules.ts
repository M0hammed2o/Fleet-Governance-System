export type ExpiryRuleAction = "WARN" | "REQUIRE_SUPERVISOR_APPROVAL" | "BLOCK_CLEARANCE";

export interface ExpiryEvaluation {
  isExpired: boolean;
  action: ExpiryRuleAction | null;
}

/**
 * Pure function: given a document's expiry date and the tenant's configured
 * rule for that document type, what should happen? Build brief: "Expired
 * documents must not automatically deny every movement" — so an expired
 * document with no configured rule (or a WARN rule) never blocks anything by
 * itself; only BLOCK_CLEARANCE does, and that's a tenant's explicit choice.
 */
export function evaluateDocumentExpiry(
  expiryDate: Date | null,
  configuredAction: ExpiryRuleAction | null,
  now: Date = new Date(),
): ExpiryEvaluation {
  if (!expiryDate) return { isExpired: false, action: null };
  const isExpired = expiryDate.getTime() < now.getTime();
  return { isExpired, action: isExpired ? configuredAction : null };
}

// --- Phase 4: proactive expiry reminders (distinct from the block/warn/
// require-approval evaluation above, which only fires once a document is
// ALREADY expired) --------------------------------------------------------

const MILLIS_PER_DAY = 24 * 60 * 60 * 1000;

/** Pilot V1 default: 30/14/7/1 days before expiry, plus 0 (the expired-day notice itself). */
export const DEFAULT_DOCUMENT_EXPIRY_REMINDER_MILESTONES = [30, 14, 7, 1, 0];

export function daysUntilExpiry(expiryDate: Date, now: Date): number {
  return Math.floor((expiryDate.getTime() - now.getTime()) / MILLIS_PER_DAY);
}

/**
 * The single tightest (smallest) configured milestone that currently
 * applies, or null if expiry is further away than every configured
 * milestone. Once a document is expired (daysLeft <= 0), the applicable
 * milestone is 0 if a tenant has 0 in its configured set, else null (a
 * tenant that removed the "expired" milestone gets no further reminder,
 * their explicit choice). An empty configured-milestones list (a tenant
 * that opted out of all proactive reminders for this document type) always
 * returns null — the always-on in-app "expiring soon" notice from
 * lib/notifications/tenant-notices.ts still applies regardless, since that
 * is governance-setting-driven, not tied to this per-type opt-out.
 */
export function currentDocumentExpiryMilestone(
  expiryDate: Date,
  now: Date,
  configuredMilestones: number[] = DEFAULT_DOCUMENT_EXPIRY_REMINDER_MILESTONES,
): number | null {
  const daysLeft = daysUntilExpiry(expiryDate, now);
  if (daysLeft <= 0) return configuredMilestones.includes(0) ? 0 : null;
  const applicable = configuredMilestones.filter((m) => m > 0 && daysLeft <= m);
  if (applicable.length === 0) return null;
  return Math.min(...applicable);
}
