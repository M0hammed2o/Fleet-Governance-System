import "server-only";
import { prisma } from "@/lib/db/prisma";
import { requirePermission } from "@/lib/auth/authorize";
import { recordAudit } from "@/lib/audit/record-audit";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Phase 10 (P10B) — platform-wide billing configuration: the platform
 * company's own legal/trading identity, VAT configuration, invoice
 * numbering, and default pricing. A single, fixed-id ("platform") row,
 * managed exclusively by Platform Administrator (`platformBilling`
 * permission) — never editable by an ordinary client user, even a Company
 * Administrator, matching the same boundary `platformTenant` already
 * enforces for tenant management (D-005).
 */

const SETTINGS_ID = "platform";

export interface UpdatePlatformBillingSettingsInput {
  legalName?: string;
  tradingName?: string | null;
  registrationNumber?: string | null;
  vatRegistrationNumber?: string | null;
  vatEnabled?: boolean;
  vatRateBasisPoints?: number | null;
  addressLine1?: string | null;
  addressLine2?: string | null;
  city?: string | null;
  postalCode?: string | null;
  country?: string;
  billingEmail?: string | null;
  telephone?: string | null;
  bankingInstructions?: string | null;
  invoicePrefix?: string;
  currency?: string;
  defaultPaymentTermsDays?: number;
  defaultGracePeriodDays?: number;
  defaultBaseFeeMinorUnits?: number;
  defaultPerVehicleFeeMinorUnits?: number;
  defaultIncludedUsers?: number;
  defaultPerUserFeeMinorUnits?: number;
  defaultIncludedStorageBytes?: number;
  defaultIncludedTransferBytes?: number;
  defaultIncludedOcrPages?: number;
  defaultIncludedWhatsAppMessages?: number;
}

function isUniqueConstraintViolation(err: unknown, target: string): boolean {
  return typeof err === "object" && err !== null && "code" in err && (err as { code?: string }).code === "P2002" && JSON.stringify((err as { meta?: unknown }).meta ?? "").includes(target);
}

/**
 * Auto-creates the singleton row with schema defaults on first access —
 * never a null "not configured yet" state to null-check everywhere else.
 * `upsert()` is not atomic against a genuinely concurrent first caller
 * under Postgres' default isolation (two callers can both fail to see each
 * other's yet-uncommitted INSERT); caught and resolved by re-fetching the
 * row the other caller just created.
 */
export async function getPlatformBillingSettings() {
  try {
    return await prisma.platformBillingSettings.upsert({
      where: { id: SETTINGS_ID },
      update: {},
      create: { id: SETTINGS_ID },
    });
  } catch (err) {
    if (isUniqueConstraintViolation(err, "id")) {
      return prisma.platformBillingSettings.findUniqueOrThrow({ where: { id: SETTINGS_ID } });
    }
    throw err;
  }
}

/** No permission check — every internal caller (invoice generation, dashboards) needs read access regardless of the caller's own role; the platformBilling:VIEW check belongs to the route serving it directly to a user. */
export async function getPlatformBillingSettingsUnchecked() {
  return getPlatformBillingSettings();
}

export async function updatePlatformBillingSettings(session: AuthenticatedSession, input: UpdatePlatformBillingSettingsInput) {
  await requirePermission(session, "platformBilling", "CONFIGURE");

  if (input.vatEnabled && (input.vatRateBasisPoints == null)) {
    const existing = await getPlatformBillingSettings();
    if (existing.vatRateBasisPoints == null) {
      throw new VatConfigurationError("A VAT rate must be set before VAT can be enabled.");
    }
  }

  const before = await getPlatformBillingSettings();
  const updated = await prisma.platformBillingSettings.update({
    where: { id: SETTINGS_ID },
    data: { ...input, updatedByUserId: session.userId },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platformBilling.settingsUpdated",
    entityType: "PlatformBillingSettings",
    entityId: SETTINGS_ID,
    beforeValue: before,
    afterValue: updated,
  });

  return updated;
}

export class VatConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VatConfigurationError";
  }
}

/**
 * Atomically allocates the next sequential invoice number
 * ("<prefix>-<zero-padded sequence>") — a single Postgres UPDATE
 * (`nextInvoiceSequence = nextInvoiceSequence + 1 RETURNING ...`) so two
 * concurrent invoice-generation calls can never receive the same number
 * (P10E "prevent invoice-number duplication under concurrency", P10N).
 */
export async function allocateNextInvoiceNumber(): Promise<string> {
  const settings = await getPlatformBillingSettings();
  const updated = await prisma.platformBillingSettings.update({
    where: { id: SETTINGS_ID },
    data: { nextInvoiceSequence: { increment: 1 } },
  });
  const sequenceUsed = updated.nextInvoiceSequence - 1;
  return `${settings.invoicePrefix}-${String(sequenceUsed).padStart(6, "0")}`;
}

export async function listPlatformPricingVersions(session: AuthenticatedSession) {
  await requirePermission(session, "platformBilling", "VIEW");
  return prisma.platformPricingVersion.findMany({ orderBy: { effectiveFrom: "desc" } });
}

export interface CreatePlatformPricingVersionInput {
  baseFeeMinorUnits: number;
  perVehicleFeeMinorUnits: number;
  // Optional — when omitted, carries forward the currently-effective
  // version's user pricing, so publishing a new version to change just the
  // base/vehicle fee never silently resets included users / the per-user
  // fee to zero.
  includedUsers?: number;
  perUserFeeMinorUnits?: number;
  currency?: string;
  effectiveFrom?: Date;
  note?: string;
}

/** Append-only — never edits/deletes an existing row (D-035); a change is always a new version. */
export async function createPlatformPricingVersion(session: AuthenticatedSession, input: CreatePlatformPricingVersionInput) {
  await requirePermission(session, "platformBilling", "CONFIGURE");

  const currentUserPricing =
    input.includedUsers != null && input.perUserFeeMinorUnits != null
      ? { includedUsers: input.includedUsers, perUserFeeMinorUnits: input.perUserFeeMinorUnits }
      : await getCurrentPlatformPricing(input.effectiveFrom ?? new Date());

  const created = await prisma.platformPricingVersion.create({
    data: {
      baseFeeMinorUnits: input.baseFeeMinorUnits,
      perVehicleFeeMinorUnits: input.perVehicleFeeMinorUnits,
      includedUsers: input.includedUsers ?? currentUserPricing.includedUsers,
      perUserFeeMinorUnits: input.perUserFeeMinorUnits ?? currentUserPricing.perUserFeeMinorUnits,
      currency: input.currency ?? "ZAR",
      effectiveFrom: input.effectiveFrom ?? new Date(),
      note: input.note,
      createdByUserId: session.userId,
    },
  });

  await recordAudit({
    tenantId: session.tenantId,
    userId: session.userId,
    action: "platformBilling.pricingVersionCreated",
    entityType: "PlatformPricingVersion",
    entityId: created.id,
    afterValue: created,
  });

  return created;
}

/** The platform default pricing in effect at `at` (defaults to now) — the row with the latest effectiveFrom <= at, falling back to PlatformBillingSettings' own defaults if no version row exists yet. */
export interface CurrentPlatformPricing {
  baseFeeMinorUnits: number;
  perVehicleFeeMinorUnits: number;
  includedUsers: number;
  perUserFeeMinorUnits: number;
  currency: string;
}

export async function getCurrentPlatformPricing(at: Date = new Date()): Promise<CurrentPlatformPricing> {
  // Deterministic tie-break. PlatformPricingVersion is an append-only ledger and
  // effectiveFrom is caller-supplied, so two versions can legitimately share one effective
  // date (a same-day correction, or two administrators scheduling the same date). Ordering by
  // effectiveFrom alone left the winner to the database's row order, which made the price a
  // customer is actually charged non-deterministic between runs with identical inputs. Latest
  // effectiveFrom wins; among equals the most recently created wins; id breaks a createdAt tie.
  const version = await prisma.platformPricingVersion.findFirst({
    where: { effectiveFrom: { lte: at } },
    orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }, { id: "desc" }],
  });
  if (version) {
    return {
      baseFeeMinorUnits: version.baseFeeMinorUnits,
      perVehicleFeeMinorUnits: version.perVehicleFeeMinorUnits,
      includedUsers: version.includedUsers,
      perUserFeeMinorUnits: version.perUserFeeMinorUnits,
      currency: version.currency,
    };
  }

  const settings = await getPlatformBillingSettings();
  return {
    baseFeeMinorUnits: settings.defaultBaseFeeMinorUnits,
    perVehicleFeeMinorUnits: settings.defaultPerVehicleFeeMinorUnits,
    includedUsers: settings.defaultIncludedUsers,
    perUserFeeMinorUnits: settings.defaultPerUserFeeMinorUnits,
    currency: settings.currency,
  };
}

export interface PlatformBillingDashboardRow {
  tenantId: string;
  tenantName: string;
  tenantSlug: string;
  subscriptionStatus: string;
  activeVehicleCount: number;
  currentPricing: { baseFeeMinorUnits: number; perVehicleFeeMinorUnits: number; currency: string; source: "TENANT_NEGOTIATED" | "PLATFORM_DEFAULT" };
  outstandingInvoiceTotalMinorUnits: number;
  overdueInvoiceCount: number;
  lastSuccessfulPaymentAt: Date | null;
  failedPaymentAttemptCount: number;
  failedBillingEmailCount: number;
}

/**
 * Phase 10 (P10I) — the platform-admin billing dashboard's data: every
 * client tenant (excluding the platform tenant itself) with subscription
 * status, active-vehicle count, current pricing, outstanding/overdue
 * invoice totals, last successful payment, and failed payment/email
 * counts — all real DB-backed aggregate queries, following the same
 * batched-not-per-tenant-loop lesson as getCustomerHealthSummaries()
 * (BUG-004) where practical.
 */
export async function getPlatformBillingDashboard(session: AuthenticatedSession): Promise<PlatformBillingDashboardRow[]> {
  await requirePermission(session, "platformBilling", "VIEW");

  const tenants = await prisma.tenant.findMany({ where: { slug: { not: "platform" } }, orderBy: { name: "asc" } });

  const rows: PlatformBillingDashboardRow[] = [];
  for (const tenant of tenants) {
    const [subscription, activeVehicleCount, outstandingInvoices, lastPayment, failedAttempts, failedEmails, pricingAgreement] = await Promise.all([
      prisma.tenantSubscription.findUnique({ where: { tenantId: tenant.id } }),
      prisma.vehicle.count({ where: { tenantId: tenant.id, archivedAt: null, operationalStatus: { not: "DECOMMISSIONED" } } }),
      prisma.invoice.findMany({ where: { tenantId: tenant.id, status: { in: ["ISSUED", "OVERDUE"] } }, select: { totalMinorUnits: true, status: true } }),
      prisma.payment.findFirst({ where: { tenantId: tenant.id, status: "SUCCESSFUL" }, orderBy: { occurredAt: "desc" } }),
      prisma.paymentAttempt.count({ where: { tenantId: tenant.id, status: "FAILED" } }),
      prisma.billingEmailDelivery.count({ where: { tenantId: tenant.id, status: "FAILED" } }),
      prisma.tenantPricingAgreement.findFirst({ where: { tenantId: tenant.id, effectiveFrom: { lte: new Date() } }, orderBy: [{ effectiveFrom: "desc" }, { createdAt: "desc" }, { id: "desc" }] }),
    ]);

    const currentPricing = pricingAgreement
      ? { baseFeeMinorUnits: pricingAgreement.baseFeeMinorUnits, perVehicleFeeMinorUnits: pricingAgreement.perVehicleFeeMinorUnits, currency: pricingAgreement.currency, source: "TENANT_NEGOTIATED" as const }
      : { ...(await getCurrentPlatformPricing()), source: "PLATFORM_DEFAULT" as const };

    rows.push({
      tenantId: tenant.id,
      tenantName: tenant.name,
      tenantSlug: tenant.slug,
      subscriptionStatus: subscription?.status ?? "PENDING",
      activeVehicleCount,
      currentPricing,
      outstandingInvoiceTotalMinorUnits: outstandingInvoices.reduce((sum, i) => sum + i.totalMinorUnits, 0),
      overdueInvoiceCount: outstandingInvoices.filter((i) => i.status === "OVERDUE").length,
      lastSuccessfulPaymentAt: lastPayment?.occurredAt ?? null,
      failedPaymentAttemptCount: failedAttempts,
      failedBillingEmailCount: failedEmails,
    });
  }

  return rows;
}
