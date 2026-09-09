import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import { getBackupDestination, upsertBackupDestination } from "@/lib/repositories/backup-destination-repository";
import { createTenant, createRole, createUser } from "./helpers/fixtures";

async function makeActor(tenantId: string) {
  const role = await createRole(tenantId);
  return createUser({ tenantId, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
}

describe("Phase 11/security review: backup destination credentialReference is write-only", () => {
  it("getBackupDestination never returns the raw credentialReference, only a boolean flag", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test", credentialReference: "super-secret-value" });

    const destination = await getBackupDestination(tenant.id);
    expect(destination).not.toBeNull();
    expect(destination).not.toHaveProperty("credentialReference");
    expect(destination!.hasCredentialReference).toBe(true);

    // Confirm the real value is genuinely persisted (not silently dropped) — just never surfaced by the read API.
    const raw = await prisma.tenantBackupDestination.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(raw.credentialReference).toBe("super-secret-value");
  });

  it("reports hasCredentialReference: false when none was ever configured", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test" });

    const destination = await getBackupDestination(tenant.id);
    expect(destination!.hasCredentialReference).toBe(false);
  });

  it("preserves an existing credentialReference when a later update submits a blank one", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test", credentialReference: "original-secret" });

    // Simulates the real UI flow: the form never gets the raw value back, so it always re-submits blank unless the admin deliberately types a new one.
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test (renamed)", hostOrEndpoint: "sftp.example.test", credentialReference: "" });

    const raw = await prisma.tenantBackupDestination.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(raw.credentialReference).toBe("original-secret");
    expect(raw.label).toBe("Test (renamed)");
  });

  it("replaces the credentialReference when a genuinely new non-empty value is submitted", async () => {
    const tenant = await createTenant();
    const actor = await makeActor(tenant.id);
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test", credentialReference: "original-secret" });
    await upsertBackupDestination({ tenantId: tenant.id, actorUserId: actor.id, type: "SFTP", label: "Test", hostOrEndpoint: "sftp.example.test", credentialReference: "rotated-secret" });

    const raw = await prisma.tenantBackupDestination.findUniqueOrThrow({ where: { tenantId: tenant.id } });
    expect(raw.credentialReference).toBe("rotated-secret");
  });
});
