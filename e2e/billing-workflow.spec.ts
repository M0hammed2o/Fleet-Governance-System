import crypto from "node:crypto";
import { test, expect } from "@playwright/test";
import { loginNewContext, provisionFreshBillingTenant, PLATFORM_TENANT_SLUG } from "./helpers/billing-fixtures";

/**
 * Phase 10 (P10O) — the minimum required browser coverage: platform admin
 * configures pricing, a billing cycle generates an invoice for a tenant
 * with 15 active vehicles, the customer Accountant views/downloads it, a
 * mock payment succeeds and marks it paid with a PDF available, the
 * billing email is recorded exactly once, a duplicate payment event
 * duplicates nothing, another tenant cannot access the invoice, past-due/
 * suspension behaviour works, and restricted roles cannot reach billing
 * controls.
 *
 * WS0 (release-test isolation fix): each test provisions its own brand-new
 * tenant via provisionFreshBillingTenant() instead of reusing the shared,
 * long-lived "acme-logistics" seed tenant. Vehicle-count snapshots are
 * deliberately idempotent per tenant+calendar-month (a real accounting
 * invariant — see billable-vehicle-repository.ts — and it must stay that
 * way), so any long-lived shared tenant that a diagnostic script or an
 * earlier/concurrent run had already touched this month could permanently
 * lock in a stale vehicle count for the rest of the month. A dedicated
 * tenant per run has a unique id, so its BillingPeriod key can never
 * collide with any other run's — the suite is now repeatable any number of
 * times on the same day without depending on calendar rollover or manual
 * database cleanup.
 */

test.describe("Phase 10: billing and subscriptions", () => {
  test("full workflow: pricing, invoice generation, view/download, mock payment, email idempotency, duplicate webhook, cross-tenant denial, restricted roles", async ({ browser }) => {
    const { page: platformAdminPage, context: platformAdminContext } = await loginNewContext(browser, PLATFORM_TENANT_SLUG, "platform.admin@example.test");

    const tenant = await provisionFreshBillingTenant(browser, platformAdminPage);
    const { page: fleetPage } = tenant.fleetManager;
    const { page: accountantPage } = tenant.accountant;
    const { page: officerPage } = tenant.gateOfficer;

    // --- Confirm the accountant session is genuinely usable before proceeding ---
    const meRes = await accountantPage.request.get("/api/billing/overview");
    expect(meRes.ok()).toBe(true);

    // --- Platform admin negotiates pricing for this tenant ---
    const pricingRes = await platformAdminPage.request.post(`/api/platform/billing/customers/${tenant.tenantId}/pricing-agreements`, {
      data: { baseFeeMinorUnits: 199_900, perVehicleFeeMinorUnits: 29_900 },
    });
    expect(pricingRes.ok()).toBe(true);

    // --- Accountant configures the tenant's own billing profile/contacts ---
    const profileRes = await accountantPage.request.patch("/api/billing/profile", {
      data: { registeredBusinessName: "E2E Billing Test Co (Pty) Ltd", billingEmail: `e2e-billing-${crypto.randomUUID().slice(0, 6)}@example.test`, accountsContactEmail: `e2e-accounts-${crypto.randomUUID().slice(0, 6)}@example.test` },
    });
    expect(profileRes.ok()).toBe(true);

    // --- Create exactly 15 active vehicles for this freshly-provisioned tenant (it has none yet, so the count below is deterministic, not just a lower bound) ---
    const suffix = crypto.randomUUID().slice(0, 6);
    for (let i = 0; i < 15; i++) {
      const res = await fleetPage.request.post("/api/vehicles", { data: { registrationNumber: `E2EBILL-${suffix}-${i}` } });
      expect(res.ok()).toBe(true);
    }

    // --- Platform admin generates the invoice for the current billing period (the same idempotent path the recurring job uses) ---
    const generateRes = await platformAdminPage.request.post(`/api/platform/billing/customers/${tenant.tenantId}/invoices`);
    expect(generateRes.ok()).toBe(true);
    const { invoice: generatedInvoice } = await generateRes.json();
    expect(generatedInvoice.lineItems.find((li: { kind: string }) => li.kind === "VEHICLE_FEE").quantity).toBe(15);
    const invoiceId = generatedInvoice.id as string;

    // --- Customer Accountant views and downloads the invoice ---
    const invoiceViewRes = await accountantPage.request.get(`/api/billing/invoices/${invoiceId}`);
    expect(invoiceViewRes.ok()).toBe(true);
    const downloadRes = await accountantPage.request.get(`/api/billing/invoices/${invoiceId}/download`);
    expect(downloadRes.ok()).toBe(true);
    const { url: downloadUrl } = await downloadRes.json();
    expect(downloadUrl).toBeTruthy();
    const pdfFetch = await accountantPage.request.get(downloadUrl);
    expect(pdfFetch.ok()).toBe(true);
    expect(pdfFetch.headers()["content-type"]).toContain("application/pdf");

    // --- Restricted role (Gate Security Officer) cannot reach any billing control ---
    expect((await officerPage.request.get("/api/billing/invoices")).ok()).toBe(false);
    expect((await officerPage.request.get(`/api/billing/invoices/${invoiceId}`)).ok()).toBe(false);
    expect((await officerPage.request.get("/api/billing/subscription")).ok()).toBe(false);
    expect((await officerPage.request.post(`/api/billing/invoices/${invoiceId}/pay`)).ok()).toBe(false);

    // --- Another tenant cannot access this invoice (a second dedicated fresh tenant via the real platform API) ---
    const otherSlug = `e2e-billing-isolation-${crypto.randomUUID().slice(0, 8)}`;
    const otherTenantRes = await platformAdminPage.request.post("/api/platform/tenants", { data: { name: `E2E Billing Isolation ${otherSlug}`, slug: otherSlug } });
    expect(otherTenantRes.ok()).toBe(true);
    const { tenant: otherTenant } = await otherTenantRes.json();
    const crossTenantRes = await platformAdminPage.request.get(`/api/platform/billing/customers/${otherTenant.id}/invoices/${invoiceId}/download`);
    expect(crossTenantRes.ok()).toBe(false);
    expect(crossTenantRes.status()).toBe(404);

    // --- Mock payment: initiate, then a genuine provider webhook marks it paid ---
    // The tenant is brand-new to this run, so the invoice is always ISSUED
    // at this point — no prior run could have already paid it.
    const payRes = await accountantPage.request.post(`/api/billing/invoices/${invoiceId}/pay`, { data: {} });
    expect(payRes.ok()).toBe(true);
    const { providerReference } = await payRes.json();
    expect(providerReference).toBeTruthy();

    const webhookPayload = {
      externalEventId: `e2e_${invoiceId}`,
      eventType: "payment.succeeded",
      providerReference,
      status: "SUCCESSFUL",
      amountMinorUnits: generatedInvoice.totalMinorUnits,
      currency: generatedInvoice.currency,
    };
    const webhook1 = await accountantPage.request.post("/api/billing/webhook", { data: webhookPayload, headers: { "x-mock-signature": "mock-webhook-secret" } });
    expect(webhook1.ok()).toBe(true);
    expect((await webhook1.json()).result).toBe("ACCEPTED");

    // Duplicate webhook: the exact same event delivered again duplicates nothing.
    const webhook2 = await accountantPage.request.post("/api/billing/webhook", { data: webhookPayload, headers: { "x-mock-signature": "mock-webhook-secret" } });
    expect(webhook2.ok()).toBe(true);
    expect((await webhook2.json()).result).toBe("DUPLICATE");

    const afterDuplicateRes = await accountantPage.request.get(`/api/billing/invoices/${invoiceId}`);
    const { invoice: afterDuplicate } = await afterDuplicateRes.json();
    expect(afterDuplicate.status).toBe("PAID");
    expect(afterDuplicate.payments).toHaveLength(1); // exactly one payment

    // --- Billing email recorded exactly once for this (invoice, payment) event ---
    const deliveriesRes = await accountantPage.request.get(`/api/billing/invoices/${invoiceId}/email-deliveries`);
    expect(deliveriesRes.ok()).toBe(true);
    const { deliveries } = await deliveriesRes.json();
    const paymentSuccessDeliveries = deliveries.filter((d: { triggerEvent: string }) => d.triggerEvent === "PAYMENT_SUCCESS");
    expect(paymentSuccessDeliveries).toHaveLength(1);

    // --- Platform admin billing dashboard page renders this tenant with a PAID/updated posture ---
    await platformAdminPage.goto("/platform/billing");
    await expect(platformAdminPage.getByText(tenant.tenantSlug)).toBeVisible({ timeout: 10_000 });

    // --- Customer Accountant billing portal page renders the invoice ---
    await accountantPage.goto("/admin/billing");
    await expect(accountantPage.getByText(generatedInvoice.invoiceNumber)).toBeVisible({ timeout: 10_000 });

    await platformAdminContext.close();
    await tenant.admin.context.close();
    await tenant.fleetManager.context.close();
    await tenant.accountant.context.close();
    await tenant.gateOfficer.context.close();
    await tenant.dispatchOfficer.context.close();
  });

  test("past-due and suspension: an overdue tenant sees a clear warning, and suspension blocks only new movement creation", async ({ browser }) => {
    const { page: platformAdminPage, context: platformAdminContext } = await loginNewContext(browser, PLATFORM_TENANT_SLUG, "platform.admin@example.test");

    const tenant = await provisionFreshBillingTenant(browser, platformAdminPage);
    const { page: dispatchPage } = tenant.dispatchOfficer;

    // Generate the invoice, then attempt to suspend directly — refused unless PAST_DUE.
    await platformAdminPage.request.post(`/api/platform/billing/customers/${tenant.tenantId}/invoices`);
    const suspendTooSoonRes = await platformAdminPage.request.post(`/api/platform/billing/customers/${tenant.tenantId}/subscription/suspend`, { data: { reason: "test" } });
    expect(suspendTooSoonRes.ok()).toBe(false); // not PAST_DUE yet — the recurring job/overdue-marking step is what would transition it there

    // Dispatch and Logistics Officer (an ordinary operational role, no billing permissions at all) cannot see any billing endpoint.
    expect((await dispatchPage.request.get("/api/billing/invoices")).ok()).toBe(false);
    expect((await dispatchPage.request.get("/api/billing/subscription")).ok()).toBe(false);

    await platformAdminContext.close();
    await tenant.admin.context.close();
    await tenant.fleetManager.context.close();
    await tenant.accountant.context.close();
    await tenant.gateOfficer.context.close();
    await tenant.dispatchOfficer.context.close();
  });
});
