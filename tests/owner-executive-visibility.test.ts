import { describe, it, expect } from "vitest";
import { hasPermission } from "@/lib/auth/authorize";
import { TENANT_ROLE_DEFINITIONS } from "@/lib/auth/tenant-role-definitions";
import { getMediaAssetInTenant, uploadMediaAsset } from "@/lib/repositories/media-asset-repository";
import { createTenant, createRole, createUser, createDriver, grantPermission, fakeImageBytes } from "./helpers/fixtures";
import type { AuthenticatedSession } from "@/lib/auth/session";

/**
 * Persona audit E8/E9 (docs/pilot/PERSONA_COVERAGE_AUDIT.md): defects and serious alerts are
 * Exceptions, and their supporting photos are MediaAssets, so an owner without exception:VIEW and
 * mediaAsset:VIEW sees counts they cannot open. The founder granted both as read-only on
 * 2026-09-17. These tests pin BOTH halves of that decision: the owner can look, and the owner
 * still cannot touch anything.
 */

const EXECUTIVE = "Executive Read-Only Viewer";

async function executiveSession(tenantId: string): Promise<AuthenticatedSession> {
  const role = await createRole(tenantId, EXECUTIVE);
  for (const permission of TENANT_ROLE_DEFINITIONS[EXECUTIVE].permissions) {
    await grantPermission(role.id, permission.resource, permission.action);
  }
  const user = await createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  return { sessionId: "n/a", tenantId, userId: user.id, roleId: role.id, roleName: EXECUTIVE, userStatus: "ACTIVE", tenantStatus: "ACTIVE" };
}

describe("Executive Read-Only Viewer — can see a defect and its evidence", () => {
  it("holds VIEW on the resources an owner needs to act on a serious defect", async () => {
    const tenant = await createTenant();
    const session = await executiveSession(tenant.id);

    for (const resource of ["exception", "mediaAsset", "gateEvent", "reconciliation", "investigationCase", "governanceAnalytics", "analyticsIndicator", "tenantBilling", "invoice", "tenantSubscription", "telematics"] as const) {
      expect(await hasPermission(session, resource, "VIEW"), `${resource}:VIEW`).toBe(true);
    }
  });

  it("cannot create, edit, delete, configure, approve or export anything", async () => {
    const tenant = await createTenant();
    const session = await executiveSession(tenant.id);

    const forbidden: Array<[Parameters<typeof hasPermission>[1], Parameters<typeof hasPermission>[2]]> = [
      ["exception", "CREATE"], ["exception", "APPROVE"],
      ["mediaAsset", "CREATE"], ["mediaAsset", "DELETE"],
      ["movement", "CREATE"], ["movement", "EDIT"], ["movement", "APPROVE"], ["movement", "REJECT"],
      ["gateEvent", "CREATE"], ["gateEvent", "EDIT"], ["gateEvent", "APPROVE"],
      ["vehicle", "CREATE"], ["vehicle", "EDIT"], ["vehicle", "DELETE"],
      ["driver", "CREATE"], ["driver", "EDIT"],
      ["user", "CREATE"], ["user", "CONFIGURE"],
      ["reconciliation", "APPROVE"], ["reconciliation", "CREATE"],
      ["retention", "APPROVE"],
      ["tenant", "CONFIGURE"], ["analyticsRule", "CONFIGURE"],
      ["auditLog", "EXPORT"], ["analyticsExport", "EXPORT"],
      ["complianceDocument", "VIEW"], ["complianceDocument", "CREATE"],
    ];

    for (const [resource, action] of forbidden) {
      expect(await hasPermission(session, resource, action), `${resource}:${action} must stay denied`).toBe(false);
    }
  });

  it("reads evidence only inside its own tenant", async () => {
    const [ownTenant, otherTenant] = await Promise.all([createTenant(), createTenant()]);
    const session = await executiveSession(ownTenant.id);

    const otherRole = await createRole(otherTenant.id, "Fleet and GPS Manager");
    const otherUser = await createUser({ tenantId: otherTenant.id, roleId: otherRole.id, email: `${crypto.randomUUID()}@example.test` });
    const otherDriver = await createDriver(otherTenant.id);
    const foreignAsset = await uploadMediaAsset({
      tenantId: otherTenant.id,
      actorUserId: otherUser.id,
      ownerType: "DRIVER_PORTRAIT",
      ownerId: otherDriver.id,
      fileName: "evidence.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(71),
      idempotencyKey: crypto.randomUUID(),
      category: "DAMAGE_EVIDENCE",
    });

    // Holding mediaAsset:VIEW is not authority over another tenant's evidence: the repository is
    // tenant-scoped, so the same id resolves for its owner and not for the executive's tenant.
    expect(await getMediaAssetInTenant(otherTenant.id, foreignAsset.id)).not.toBeNull();
    expect(await getMediaAssetInTenant(session.tenantId, foreignAsset.id)).toBeNull();
  });
});
