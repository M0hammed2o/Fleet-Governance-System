import "server-only";
import { prisma } from "@/lib/db/prisma";
import { tenantWhere } from "@/lib/db/tenant-scope";
import { recordAudit } from "@/lib/audit/record-audit";

/**
 * Tenant-configurable operating-governance thresholds — Pilot V1. Each key
 * has a conservative default matching the value this system used before it
 * became configurable (see the git history of discrepancy-engine.ts for the
 * ODOMETER/FUEL defaults), so an unconfigured tenant behaves exactly as
 * before. Changing a value supersedes the previous row rather than mutating
 * it (TenantGovernanceSetting.supersededAt) — records already built under
 * the old value (a Reconciliation, an Exception) are never reinterpreted.
 */
export const GOVERNANCE_SETTING_KEYS = {
  ODOMETER_VARIANCE_TOLERANCE_PERCENT: "ODOMETER_VARIANCE_TOLERANCE_PERCENT",
  FUEL_DROP_THRESHOLD_PERCENT: "FUEL_DROP_THRESHOLD_PERCENT",
  LATE_RETURN_TOLERANCE_MINUTES: "LATE_RETURN_TOLERANCE_MINUTES",
  TRACKER_RETURN_TIME_VARIANCE_MINUTES: "TRACKER_RETURN_TIME_VARIANCE_MINUTES",
  TRACKER_ODOMETER_VARIANCE_KM: "TRACKER_ODOMETER_VARIANCE_KM",
  DOCUMENT_EXPIRY_WARNING_DAYS: "DOCUMENT_EXPIRY_WARNING_DAYS",
  TRACKER_BACKFILL_WINDOW_HOURS: "TRACKER_BACKFILL_WINDOW_HOURS",
  STOPPED_DWELL_MINUTES: "STOPPED_DWELL_MINUTES",
} as const;

export type GovernanceSettingKey = (typeof GOVERNANCE_SETTING_KEYS)[keyof typeof GOVERNANCE_SETTING_KEYS];

interface GovernanceSettingDefault {
  key: GovernanceSettingKey;
  label: string;
  description: string;
  numericValue: number;
  unit: string;
  minimum: number;
  maximum: number;
}

export const GOVERNANCE_SETTING_DEFAULTS: readonly GovernanceSettingDefault[] = [
  {
    key: "ODOMETER_VARIANCE_TOLERANCE_PERCENT",
    label: "Odometer excess-mileage tolerance",
    description: "How far actual distance travelled may exceed the planned trip distance before a MEDIUM odometer discrepancy is raised.",
    numericValue: 15,
    unit: "%",
    minimum: 0,
    maximum: 200,
  },
  {
    key: "FUEL_DROP_THRESHOLD_PERCENT",
    label: "Fuel-level drop threshold",
    description: "A fuel-level drop of at least this many percentage points in one movement raises a HIGH fuel discrepancy.",
    numericValue: 75,
    unit: "%",
    minimum: 1,
    maximum: 100,
  },
  {
    key: "LATE_RETURN_TOLERANCE_MINUTES",
    label: "Late-return grace period",
    description: "Minutes after the expected return time before a return is treated as late. 0 preserves the original no-grace-period behaviour.",
    numericValue: 0,
    unit: "minutes",
    minimum: 0,
    maximum: 1440,
  },
  {
    key: "TRACKER_RETURN_TIME_VARIANCE_MINUTES",
    label: "Tracker-vs-gate return time variance",
    description: "How far the tracker-observed site arrival time may differ from the gate-recorded return time before a discrepancy is raised.",
    numericValue: 15,
    unit: "minutes",
    minimum: 1,
    maximum: 240,
  },
  {
    key: "TRACKER_ODOMETER_VARIANCE_KM",
    label: "Tracker-vs-gate odometer variance",
    description: "How far the tracker-reported odometer may differ from the gate-recorded odometer before a discrepancy is raised.",
    numericValue: 5,
    unit: "km",
    minimum: 0,
    maximum: 500,
  },
  {
    key: "DOCUMENT_EXPIRY_WARNING_DAYS",
    label: "Document expiry warning window",
    description: "How many days before a compliance document's expiry date it starts appearing as an upcoming-expiry warning.",
    numericValue: 30,
    unit: "days",
    minimum: 1,
    maximum: 180,
  },
  {
    key: "TRACKER_BACKFILL_WINDOW_HOURS",
    label: "Tracker backfill window",
    description: "How long the tracker-reconciliation backfill job keeps retrying a movement with no tracker data yet, before giving up and marking it EXPIRED.",
    numericValue: 48,
    unit: "hours",
    minimum: 1,
    maximum: 336,
  },
  {
    key: "STOPPED_DWELL_MINUTES",
    label: "Stop dwell threshold",
    description: "How long a vehicle must show a continuous near-zero-speed reading before a stop-too-long alert is raised. A single reading never triggers this on its own.",
    numericValue: 15,
    unit: "minutes",
    minimum: 1,
    maximum: 480,
  },
] as const;

const DEFAULTS_BY_KEY = new Map(GOVERNANCE_SETTING_DEFAULTS.map((d) => [d.key, d]));

export class GovernanceSettingUnknownKeyError extends Error {
  constructor(key: string) {
    super(`"${key}" is not a recognised governance setting.`);
    this.name = "GovernanceSettingUnknownKeyError";
  }
}

export class GovernanceSettingOutOfRangeError extends Error {
  constructor(key: string, minimum: number, maximum: number) {
    super(`"${key}" must be between ${minimum} and ${maximum}.`);
    this.name = "GovernanceSettingOutOfRangeError";
  }
}

export interface ResolvedGovernanceSetting {
  key: GovernanceSettingKey;
  label: string;
  description: string;
  unit: string;
  value: number;
  isDefault: boolean;
  configuredByUserId: string | null;
  effectiveFrom: Date;
  reason: string | null;
}

/** Every tenant's active setting for every known key — defaults filled in for anything never overridden. */
export async function getGovernanceSettings(tenantId: string): Promise<ResolvedGovernanceSetting[]> {
  const active = await prisma.tenantGovernanceSetting.findMany({
    where: tenantWhere(tenantId, { supersededAt: null }),
  });
  const byKey = new Map(active.map((row) => [row.key, row]));

  return GOVERNANCE_SETTING_DEFAULTS.map((def) => {
    const row = byKey.get(def.key);
    return {
      key: def.key,
      label: def.label,
      description: def.description,
      unit: def.unit,
      value: row?.numericValue ?? def.numericValue,
      isDefault: !row,
      configuredByUserId: row?.configuredByUserId ?? null,
      effectiveFrom: row?.effectiveFrom ?? new Date(0),
      reason: row?.reason ?? null,
    };
  });
}

/** A single resolved value, for call sites (discrepancy engine, reconciliation) that only need one number. */
export async function getGovernanceSettingValue(tenantId: string, key: GovernanceSettingKey): Promise<number> {
  const row = await prisma.tenantGovernanceSetting.findFirst({
    where: tenantWhere(tenantId, { key, supersededAt: null }),
  });
  return row?.numericValue ?? DEFAULTS_BY_KEY.get(key)!.numericValue;
}

/** Fetches every threshold this session's reconciliation/discrepancy pass needs in one round trip. */
export async function getReconciliationGovernanceSettings(tenantId: string) {
  const rows = await prisma.tenantGovernanceSetting.findMany({
    where: tenantWhere(tenantId, {
      key: {
        in: [
          GOVERNANCE_SETTING_KEYS.ODOMETER_VARIANCE_TOLERANCE_PERCENT,
          GOVERNANCE_SETTING_KEYS.FUEL_DROP_THRESHOLD_PERCENT,
          GOVERNANCE_SETTING_KEYS.TRACKER_RETURN_TIME_VARIANCE_MINUTES,
          GOVERNANCE_SETTING_KEYS.TRACKER_ODOMETER_VARIANCE_KM,
        ],
      },
      supersededAt: null,
    }),
  });
  const byKey = new Map(rows.map((r) => [r.key, r.numericValue]));
  const value = (key: GovernanceSettingKey) => byKey.get(key) ?? DEFAULTS_BY_KEY.get(key)!.numericValue;
  return {
    odometerVarianceTolerancePercent: value("ODOMETER_VARIANCE_TOLERANCE_PERCENT"),
    fuelDropThresholdPercent: value("FUEL_DROP_THRESHOLD_PERCENT"),
    trackerReturnTimeVarianceMinutes: value("TRACKER_RETURN_TIME_VARIANCE_MINUTES"),
    trackerOdometerVarianceKm: value("TRACKER_ODOMETER_VARIANCE_KM"),
  };
}

export interface UpdateGovernanceSettingInput {
  tenantId: string;
  key: string;
  value: number;
  reason: string;
  actorUserId: string;
}

/** Supersedes the current active row (if any) and inserts a new one — never mutates history. */
export async function updateGovernanceSetting(input: UpdateGovernanceSettingInput): Promise<ResolvedGovernanceSetting> {
  const def = DEFAULTS_BY_KEY.get(input.key as GovernanceSettingKey);
  if (!def) throw new GovernanceSettingUnknownKeyError(input.key);
  if (!Number.isFinite(input.value) || input.value < def.minimum || input.value > def.maximum) {
    throw new GovernanceSettingOutOfRangeError(input.key, def.minimum, def.maximum);
  }

  const now = new Date();
  const { created, previous } = await prisma.$transaction(async (tx) => {
    const previous = await tx.tenantGovernanceSetting.findFirst({
      where: { tenantId: input.tenantId, key: input.key, supersededAt: null },
    });
    await tx.tenantGovernanceSetting.updateMany({
      where: { tenantId: input.tenantId, key: input.key, supersededAt: null },
      data: { supersededAt: now },
    });
    const created = await tx.tenantGovernanceSetting.create({
      data: {
        tenantId: input.tenantId,
        key: input.key,
        numericValue: input.value,
        isDefault: false,
        reason: input.reason,
        configuredByUserId: input.actorUserId,
        effectiveFrom: now,
      },
    });
    return { created, previous };
  });

  await recordAudit({
    tenantId: input.tenantId,
    userId: input.actorUserId,
    action: "governanceSetting.updated",
    entityType: "TenantGovernanceSetting",
    entityId: created.id,
    beforeValue: previous ? { key: input.key, value: previous.numericValue, reason: previous.reason } : null,
    afterValue: { key: input.key, value: input.value, reason: input.reason },
  });

  return {
    key: def.key,
    label: def.label,
    description: def.description,
    unit: def.unit,
    value: input.value,
    isDefault: false,
    configuredByUserId: input.actorUserId,
    effectiveFrom: now,
    reason: input.reason,
  };
}
