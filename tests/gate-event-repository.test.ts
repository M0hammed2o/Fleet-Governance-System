import { describe, it, expect } from "vitest";
import { prisma } from "@/lib/db/prisma";
import {
  startGateEvent,
  moveToIdentityPending,
  verifyIdentityForGateEvent,
  beginVehicleChecks,
  recordInspectionResult,
  raiseException,
  reportDriverMismatch,
  DRIVER_MISMATCH_EXCEPTION_CODE,
  escalateExceptionToSupervisor,
  resolveException,
  clearGateEvent,
  denyGateEvent,
  completeGateEvent,
  cancelGateEvent,
  findOpenGateEventForMovement,
  getGateEventInTenant,
  MovementNotApprovedError,
  DriverNotAvailableError,
  VehicleNotAvailableError,
  SelfApprovalNotAllowedError,
  ExceptionAlreadyResolvedError,
  ExceptionNotEscalatedError,
  GateEventPreconditionError,
  InspectionItemNotFoundError,
  EvidenceRequiredError,
} from "@/lib/repositories/gate-event-repository";
import { uploadMediaAsset } from "@/lib/repositories/media-asset-repository";
import { createMovement } from "@/lib/repositories/movement-repository";
import { InvalidGateEventTransitionError } from "@/lib/gate-events/state-machine";
import { createTenant, createRole, createUser, createSite, createGate, createDriver, createVehicle, fakeImageBytes } from "./helpers/fixtures";

async function baseSetup() {
  const tenant = await createTenant();
  const role = await createRole(tenant.id);
  const requester = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const officer = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const supervisor = await createUser({ tenantId: tenant.id, roleId: role.id, email: `${crypto.randomUUID()}@example.test` });
  const site = await createSite(tenant.id);
  const gate = await createGate(tenant.id, site.id);
  const driver = await createDriver(tenant.id);
  const vehicle = await createVehicle(tenant.id);
  return { tenant, requester, officer, supervisor, site, gate, driver, vehicle };
}

async function approvedMovement(tenantId: string, siteId: string, vehicleId: string, driverId: string, requesterUserId: string) {
  const movement = await createMovement({
    tenantId,
    siteId,
    vehicleId,
    driverId,
    movementType: "DELIVERY",
    requesterUserId,
  });
  return prisma.movementAuthorisation.update({ where: { id: movement.id }, data: { status: "APPROVED" } });
}

async function template(tenantId: string) {
  return prisma.inspectionTemplate.create({
    data: {
      tenantId,
      name: `Template ${crypto.randomUUID()}`,
      version: 1,
      isActive: true,
      items: {
        create: [
          { section: "VEHICLE_IDENTITY", label: "Registration matches", sortOrder: 0, responseType: "CHECK" },
          {
            section: "TYRES_WHEELS",
            label: "Tyre tread depth",
            sortOrder: 1,
            responseType: "READING",
            unit: "mm",
            defaultExceptionSeverity: "HIGH",
            requiresSupervisorApprovalOnFail: true,
          },
        ],
      },
    },
    include: { items: true },
  });
}

describe("startGateEvent eligibility and idempotency", () => {
  it("rejects starting a gate event for a movement that is not APPROVED", async () => {
    const { tenant, requester, site, driver, vehicle } = await baseSetup();
    const movement = await createMovement({
      tenantId: tenant.id,
      siteId: site.id,
      vehicleId: vehicle.id,
      driverId: driver.id,
      movementType: "DELIVERY",
      requesterUserId: requester.id,
    });
    const gate = await createGate(tenant.id, site.id);

    await expect(
      startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: requester.id }),
    ).rejects.toBeInstanceOf(MovementNotApprovedError);
  });

  it("rejects starting a gate event when the driver was suspended after the movement was approved (defense in depth)", async () => {
    const { tenant, requester, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    // Driver was fine at movement-creation/approval time, but has since been
    // suspended before physically reaching the gate — startGateEvent must
    // re-check, not just trust the earlier movement approval.
    await prisma.driver.update({ where: { id: driver.id }, data: { status: "SUSPENDED" } });

    await expect(
      startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: requester.id }),
    ).rejects.toBeInstanceOf(DriverNotAvailableError);
  });

  it("rejects starting a gate event when the vehicle was workshop-locked after the movement was approved (defense in depth)", async () => {
    const { tenant, requester, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { operationalStatus: "WORKSHOP_LOCKOUT" } });

    await expect(
      startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: requester.id }),
    ).rejects.toBeInstanceOf(VehicleNotAvailableError);
  });

  it("is idempotent: a duplicate start call returns the existing open gate event, not a second row", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);

    const first = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    const second = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });

    expect(second?.id).toBe(first?.id);
    const count = await prisma.gateEvent.count({ where: { tenantId: tenant.id, movementAuthorisationId: movement.id } });
    expect(count).toBe(1);
  });

  it("starts directly into INSPECTION_STARTED with startedAt set (combined start+begin-inspection step)", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);

    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });

    expect(gateEvent?.status).toBe("INSPECTION_STARTED");
    expect(gateEvent?.startedAt).not.toBeNull();
    const auditRow = await prisma.auditLog.findFirst({ where: { tenantId: tenant.id, action: "gateEvent.started", entityId: gateEvent!.id } });
    expect(auditRow).not.toBeNull();
  });
});

describe("identity verification wiring", () => {
  it("moves to IDENTITY_VERIFIED on a VERIFIED mock outcome", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);

    const outcome = await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture");
    expect(outcome?.outcome.result).toBe("VERIFIED");
    expect(outcome?.gateEvent?.status).toBe("IDENTITY_VERIFIED");
  });

  it("stays in IDENTITY_PENDING on a NOT_VERIFIED mock outcome (forced marker)", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);

    const outcome = await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "force:not_verified");
    expect(outcome?.outcome.result).toBe("NOT_VERIFIED");
    expect(outcome?.gateEvent).toBeNull();

    const reloaded = await getGateEventInTenant(tenant.id, gateEvent!.id);
    expect(reloaded?.status).toBe("IDENTITY_PENDING");
  });
});

describe("guided inspection and automatic exception raising", () => {
  it("a FAIL outcome on a supervisor-required item raises an exception and moves the gate event to EXCEPTION_RAISED", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const tpl = await template(tenant.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { tyrePositionConfigId: null } });
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await prisma.gateEvent.update({ where: { id: gateEvent!.id }, data: { inspectionTemplateId: tpl.id } });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);
    await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture");
    await beginVehicleChecks(tenant.id, gateEvent!.id, officer.id);

    const tyreItem = tpl.items.find((i) => i.label === "Tyre tread depth")!;

    // Tyre tread depth defaults to ON_PROBLEM evidence (schema default) —
    // a FAIL outcome requires a photo/video before it's accepted, per the
    // Pilot V1 evidence policy ("detailed evidence only on problem").
    await expect(
      recordInspectionResult({
        tenantId: tenant.id,
        gateEventId: gateEvent!.id,
        actorUserId: officer.id,
        inspectionItemId: tyreItem.id,
        outcome: "FAIL",
        readingValue: "1.0",
      }),
    ).rejects.toBeInstanceOf(EvidenceRequiredError);

    const evidence = await uploadMediaAsset({
      tenantId: tenant.id,
      actorUserId: officer.id,
      ownerType: "GATE_EVENT_INSPECTION_ITEM",
      ownerId: gateEvent!.id,
      fileName: "tyre-tread.jpg",
      contentType: "image/jpeg",
      data: await fakeImageBytes(201),
      idempotencyKey: crypto.randomUUID(),
    });

    const { result, exception } = (await recordInspectionResult({
      tenantId: tenant.id,
      gateEventId: gateEvent!.id,
      actorUserId: officer.id,
      inspectionItemId: tyreItem.id,
      outcome: "FAIL",
      readingValue: "1.0",
      evidenceMediaAssetId: evidence.id,
    }))!;

    expect(result.outcome).toBe("FAIL");
    expect(exception).not.toBeNull();
    expect(exception!.requiresSupervisorApproval).toBe(true);
    expect(exception!.severity).toBe("HIGH");

    const reloaded = await getGateEventInTenant(tenant.id, gateEvent!.id);
    expect(reloaded?.status).toBe("EXCEPTION_RAISED");
  });

  it("never requires evidence for a routine PASS outcome, even on an ON_PROBLEM-evidence item (Pilot V1: no routine evidence)", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const tpl = await template(tenant.id);
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { tyrePositionConfigId: null } });
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await prisma.gateEvent.update({ where: { id: gateEvent!.id }, data: { inspectionTemplateId: tpl.id } });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);
    await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture");
    await beginVehicleChecks(tenant.id, gateEvent!.id, officer.id);

    const tyreItem = tpl.items.find((i) => i.label === "Tyre tread depth")!;
    const { result, exception } = (await recordInspectionResult({
      tenantId: tenant.id,
      gateEventId: gateEvent!.id,
      actorUserId: officer.id,
      inspectionItemId: tyreItem.id,
      outcome: "PASS",
      readingValue: "8.0",
    }))!;

    expect(result.outcome).toBe("PASS");
    expect(exception).toBeNull();
  });
});

describe("exception resolution — hard self-approval rule (not tenant-configurable)", () => {
  async function toExceptionRaised() {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);
    const gateEvent = await startGateEvent({
      tenantId: setup.tenant.id,
      movementAuthorisationId: movement.id,
      gateId: setup.gate.id,
      direction: "ENTRY",
      securityOfficerUserId: setup.officer.id,
    });
    await moveToIdentityPending(setup.tenant.id, gateEvent!.id, setup.officer.id);
    await verifyIdentityForGateEvent(setup.tenant.id, gateEvent!.id, setup.officer.id, "normal-capture");
    await beginVehicleChecks(setup.tenant.id, gateEvent!.id, setup.officer.id);
    const exception = await raiseException({
      tenantId: setup.tenant.id,
      gateEventId: gateEvent!.id,
      actorUserId: setup.officer.id,
      description: "Serious safety concern found during inspection.",
      severity: "HIGH",
      requiresSupervisorApproval: true,
    });
    return { ...setup, gateEvent: gateEvent!, exception: exception! };
  }

  it("rejects the same officer who raised a serious exception from resolving it themselves", async () => {
    const { tenant, officer, exception } = await toExceptionRaised();

    await expect(
      resolveException({ tenantId: tenant.id, exceptionId: exception.id, actorUserId: officer.id, outcomeAction: "SUPERVISOR_APPROVAL" }),
    ).rejects.toBeInstanceOf(SelfApprovalNotAllowedError);
  });

  it("rejects resolving a serious exception before it has been escalated to SUPERVISOR_REVIEW", async () => {
    const { tenant, supervisor, exception } = await toExceptionRaised();

    await expect(
      resolveException({ tenantId: tenant.id, exceptionId: exception.id, actorUserId: supervisor.id, outcomeAction: "SUPERVISOR_APPROVAL" }),
    ).rejects.toBeInstanceOf(ExceptionNotEscalatedError);
  });

  it("rejects clearing the vehicle directly while a serious exception sits in SUPERVISOR_REVIEW — clearance must go through resolveException()'s self-approval check, not around it", async () => {
    const { tenant, officer, supervisor, gateEvent } = await toExceptionRaised();
    await escalateExceptionToSupervisor(tenant.id, gateEvent.id, supervisor.id);

    await expect(
      clearGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: supervisor.id, reason: "Attempting to skip resolution" }),
    ).rejects.toBeInstanceOf(InvalidGateEventTransitionError);
    // Also true for the officer who raised it (would be a self-approval bypass on top of the state bypass).
    await expect(
      clearGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: officer.id, reason: "Attempting to skip resolution" }),
    ).rejects.toBeInstanceOf(InvalidGateEventTransitionError);
  });

  it("allows a different (supervisor) user to resolve after escalation, returning the gate event to VEHICLE_CHECKS_IN_PROGRESS on a continue outcome", async () => {
    const { tenant, supervisor, gateEvent, exception } = await toExceptionRaised();
    await escalateExceptionToSupervisor(tenant.id, gateEvent.id, supervisor.id);

    const outcome = await resolveException({
      tenantId: tenant.id,
      exceptionId: exception.id,
      actorUserId: supervisor.id,
      outcomeAction: "CLEARED_WITH_OBSERVATION",
      resolutionNotes: "Reviewed and acceptable to proceed.",
    });

    expect(outcome?.exception.resolvedByUserId).toBe(supervisor.id);
    expect(outcome?.gateEvent?.status).toBe("VEHICLE_CHECKS_IN_PROGRESS");
  });

  it("denies the gate event on a block outcome (e.g. WORKSHOP_LOCKOUT)", async () => {
    const { tenant, supervisor, gateEvent, exception } = await toExceptionRaised();
    await escalateExceptionToSupervisor(tenant.id, gateEvent.id, supervisor.id);

    const outcome = await resolveException({
      tenantId: tenant.id,
      exceptionId: exception.id,
      actorUserId: supervisor.id,
      outcomeAction: "WORKSHOP_LOCKOUT",
    });

    expect(outcome?.gateEvent?.status).toBe("DENIED");
    expect(outcome?.gateEvent?.decision).toBe("DENIED");
  });

  it("rejects resolving an already-resolved exception", async () => {
    const { tenant, supervisor, gateEvent, exception } = await toExceptionRaised();
    await escalateExceptionToSupervisor(tenant.id, gateEvent.id, supervisor.id);
    await resolveException({ tenantId: tenant.id, exceptionId: exception.id, actorUserId: supervisor.id, outcomeAction: "WARNING" });

    await expect(
      resolveException({ tenantId: tenant.id, exceptionId: exception.id, actorUserId: supervisor.id, outcomeAction: "WARNING" }),
    ).rejects.toBeInstanceOf(ExceptionAlreadyResolvedError);
  });
});

describe("explicit wrong-driver action", () => {
  async function atState(state: "IDENTITY_PENDING" | "VEHICLE_CHECKS_IN_PROGRESS") {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);
    const gateEvent = await startGateEvent({
      tenantId: setup.tenant.id,
      movementAuthorisationId: movement.id,
      gateId: setup.gate.id,
      direction: "ENTRY",
      securityOfficerUserId: setup.officer.id,
    });
    await moveToIdentityPending(setup.tenant.id, gateEvent!.id, setup.officer.id);
    if (state === "VEHICLE_CHECKS_IN_PROGRESS") {
      await verifyIdentityForGateEvent(setup.tenant.id, gateEvent!.id, setup.officer.id, "normal-capture");
      await beginVehicleChecks(setup.tenant.id, gateEvent!.id, setup.officer.id);
    }
    return { ...setup, movement, gateEvent: gateEvent! };
  }

  it("raises a CRITICAL supervisor-required exception and escalates in one step, from the identity check", async () => {
    const { tenant, officer, gateEvent, driver, movement } = await atState("IDENTITY_PENDING");

    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Says his name is J. Nkosi, no company ID on him.",
    });

    expect(result?.exception.severity).toBe("CRITICAL");
    expect(result?.exception.requiresSupervisorApproval).toBe(true);
    expect(result?.exception.raisedByUserId).toBe(officer.id);
    // The description carries both sides so the supervisor does not have to open two screens.
    expect(result?.exception.description).toContain(driver.name);
    expect(result?.exception.description).toContain(movement.referenceCode);
    expect(result?.exception.description).toContain("J. Nkosi");
    expect(result?.gateEvent?.status).toBe("SUPERVISOR_REVIEW");
  });

  it("also works once vehicle checks have started", async () => {
    const { tenant, officer, gateEvent } = await atState("VEHICLE_CHECKS_IN_PROGRESS");

    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Different person to the approved driver.",
    });

    expect(result?.gateEvent?.status).toBe("SUPERVISOR_REVIEW");
  });

  it("accepts HIGH but nothing lower — severity is never taken below the caller's two allowed values", async () => {
    const { tenant, officer, gateEvent } = await atState("IDENTITY_PENDING");

    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Relief driver sent by the depot, not on the authorisation.",
      severity: "HIGH",
    });

    expect(result?.exception.severity).toBe("HIGH");
    expect(result?.exception.requiresSupervisorApproval).toBe(true);
  });

  it("ignores a tenant exception-type default that would downgrade it, but still files under that type", async () => {
    const { tenant, officer, gateEvent } = await atState("IDENTITY_PENDING");
    // A tenant admin could edit the catalogue entry down to a warning. The action must not
    // inherit that — the severity and the supervisor requirement are the point of the action.
    const exceptionType = await prisma.exceptionType.create({
      data: {
        tenantId: tenant.id,
        code: DRIVER_MISMATCH_EXCEPTION_CODE,
        label: "Driver mismatch",
        defaultSeverity: "LOW",
        defaultOutcomeAction: "WARNING",
        requiresSupervisorApproval: false,
      },
    });

    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Not the approved driver.",
    });

    expect(result?.exception.exceptionTypeId).toBe(exceptionType.id);
    expect(result?.exception.severity).toBe("CRITICAL");
    expect(result?.exception.requiresSupervisorApproval).toBe(true);
  });

  it("cannot be resolved by the officer who reported it", async () => {
    const { tenant, officer, gateEvent } = await atState("IDENTITY_PENDING");
    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Not the approved driver.",
    });

    await expect(
      resolveException({
        tenantId: tenant.id,
        exceptionId: result!.exception.id,
        actorUserId: officer.id,
        outcomeAction: "CLEARED_WITH_OBSERVATION",
      }),
    ).rejects.toBeInstanceOf(SelfApprovalNotAllowedError);
  });

  it("cannot be walked back to vehicle checks by starting checks again (silent-override path)", async () => {
    const { tenant, officer, gateEvent } = await atState("VEHICLE_CHECKS_IN_PROGRESS");
    await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Not the approved driver.",
    });

    // The state table permits SUPERVISOR_REVIEW -> VEHICLE_CHECKS_IN_PROGRESS, but only
    // resolveException() owns that edge. Without this precondition the officer could re-enter
    // checks and then clear the vehicle, with no supervisor ever seeing the report.
    await expect(beginVehicleChecks(tenant.id, gateEvent.id, officer.id)).rejects.toBeInstanceOf(GateEventPreconditionError);
    await expect(
      clearGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: officer.id, reason: "Looked fine after all" }),
    ).rejects.toBeInstanceOf(InvalidGateEventTransitionError);

    const after = await getGateEventInTenant(tenant.id, gateEvent.id);
    expect(after?.status).toBe("SUPERVISOR_REVIEW");
  });

  it("lets a supervisor resolve it to a security hold, which denies the gate event", async () => {
    const { tenant, officer, supervisor, gateEvent } = await atState("IDENTITY_PENDING");
    const result = await reportDriverMismatch({
      tenantId: tenant.id,
      gateEventId: gateEvent.id,
      actorUserId: officer.id,
      observedDriverDetails: "Not the approved driver.",
    });

    const resolved = await resolveException({
      tenantId: tenant.id,
      exceptionId: result!.exception.id,
      actorUserId: supervisor.id,
      outcomeAction: "SECURITY_HOLD",
      resolutionNotes: "Vehicle held, depot contacted.",
    });

    expect(resolved?.gateEvent?.status).toBe("DENIED");
  });

  it("rejects the report outside the states a gate event can raise an exception from", async () => {
    const { tenant, officer, gateEvent } = await atState("IDENTITY_PENDING");
    await cancelGateEvent(tenant.id, gateEvent.id, officer.id);

    await expect(
      reportDriverMismatch({
        tenantId: tenant.id,
        gateEventId: gateEvent.id,
        actorUserId: officer.id,
        observedDriverDetails: "Not the approved driver.",
      }),
    ).rejects.toBeInstanceOf(GateEventPreconditionError);
  });

  it("cannot be raised against another tenant's gate event", async () => {
    const { gateEvent } = await atState("IDENTITY_PENDING");
    const otherTenant = await createTenant();
    const otherRole = await createRole(otherTenant.id);
    const otherOfficer = await createUser({
      tenantId: otherTenant.id,
      roleId: otherRole.id,
      email: `${crypto.randomUUID()}@example.test`,
    });

    await expect(
      reportDriverMismatch({
        tenantId: otherTenant.id,
        gateEventId: gateEvent.id,
        actorUserId: otherOfficer.id,
        observedDriverDetails: "Not the approved driver.",
      }),
    ).resolves.toBeNull();
    expect(await prisma.exception.count({ where: { tenantId: otherTenant.id } })).toBe(0);
  });
});

describe("clearance decision and vehicle-lockout defense in depth", () => {
  async function toVehicleChecksInProgress() {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);
    const gateEvent = await startGateEvent({
      tenantId: setup.tenant.id,
      movementAuthorisationId: movement.id,
      gateId: setup.gate.id,
      direction: "ENTRY",
      securityOfficerUserId: setup.officer.id,
    });
    await moveToIdentityPending(setup.tenant.id, gateEvent!.id, setup.officer.id);
    await verifyIdentityForGateEvent(setup.tenant.id, gateEvent!.id, setup.officer.id, "normal-capture");
    await beginVehicleChecks(setup.tenant.id, gateEvent!.id, setup.officer.id);
    return { ...setup, gateEvent: gateEvent!, movement };
  }

  it("clears the vehicle and moves the linked ENTRY movement to IN_PROGRESS", async () => {
    const { tenant, officer, gateEvent, movement } = await toVehicleChecksInProgress();

    const cleared = await clearGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: officer.id, reason: "All checks passed" });
    expect(cleared?.status).toBe("CLEARED");
    expect(cleared?.decision).toBe("CLEARED");

    const reloadedMovement = await prisma.movementAuthorisation.findUnique({ where: { id: movement.id } });
    expect(reloadedMovement?.status).toBe("IN_PROGRESS");
  });

  it("rejects clearing a vehicle that was locked after the gate event started (defense in depth)", async () => {
    const { tenant, officer, gateEvent, vehicle } = await toVehicleChecksInProgress();
    await prisma.vehicle.update({ where: { id: vehicle.id }, data: { operationalStatus: "SECURITY_LOCKOUT" } });

    await expect(
      clearGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: officer.id }),
    ).rejects.toBeInstanceOf(VehicleNotAvailableError);
  });

  it("denies the vehicle with a required reason", async () => {
    const { tenant, officer, gateEvent } = await toVehicleChecksInProgress();
    const denied = await denyGateEvent({ tenantId: tenant.id, gateEventId: gateEvent.id, actorUserId: officer.id, reason: "Damage found" });
    expect(denied?.status).toBe("DENIED");
    expect(denied?.decisionReason).toBe("Damage found");
  });

  it("rejects an invalid direct transition (e.g. completing a gate event that hasn't been cleared or denied yet)", async () => {
    const { tenant, officer, gateEvent } = await toVehicleChecksInProgress();
    await expect(completeGateEvent(tenant.id, gateEvent.id, officer.id)).rejects.toBeInstanceOf(InvalidGateEventTransitionError);
  });

  it("cancels an in-flight gate event", async () => {
    const { tenant, officer, gateEvent } = await toVehicleChecksInProgress();
    const cancelled = await cancelGateEvent(tenant.id, gateEvent.id, officer.id, "Vehicle departed before inspection completed");
    expect(cancelled?.status).toBe("CANCELLED");
  });
});

describe("findOpenGateEventForMovement", () => {
  it("returns null once the gate event reaches a terminal state", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await cancelGateEvent(tenant.id, gateEvent!.id, officer.id);

    const open = await findOpenGateEventForMovement(tenant.id, movement.id);
    expect(open).toBeNull();
  });
});

// Regression coverage for a real bug found in manual curl testing: these
// precondition-on-current-status checks originally threw a plain `Error`,
// which every calling route's catch block let fall through to a generic 500
// instead of a meaningful 409/404 (see KNOWN_BUGS.md). Asserting the specific
// error class here, not just "rejects", so a future refactor can't silently
// regress back to an untyped throw.
describe("precondition violations surface as typed, catchable errors (not a generic 500)", () => {
  it("verifying identity before reaching IDENTITY_PENDING throws GateEventPreconditionError", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });

    // Still INSPECTION_STARTED — moveToIdentityPending was never called.
    await expect(
      verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture"),
    ).rejects.toBeInstanceOf(GateEventPreconditionError);
  });

  it("recording an inspection result before VEHICLE_CHECKS_IN_PROGRESS throws GateEventPreconditionError", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const tpl = await template(tenant.id);
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await prisma.gateEvent.update({ where: { id: gateEvent!.id }, data: { inspectionTemplateId: tpl.id } });

    // Still INSPECTION_STARTED — beginVehicleChecks was never called.
    await expect(
      recordInspectionResult({
        tenantId: tenant.id,
        gateEventId: gateEvent!.id,
        inspectionItemId: tpl.items[0].id,
        actorUserId: officer.id,
        outcome: "PASS",
      }),
    ).rejects.toBeInstanceOf(GateEventPreconditionError);
  });

  it("recording a result for an inspection item outside the gate event's template throws InspectionItemNotFoundError", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const tpl = await template(tenant.id);
    const otherTenant = await createTenant("Other Tenant");
    const otherTpl = await template(otherTenant.id);
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await prisma.gateEvent.update({ where: { id: gateEvent!.id }, data: { inspectionTemplateId: tpl.id } });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);
    await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture");
    await beginVehicleChecks(tenant.id, gateEvent!.id, officer.id);

    await expect(
      recordInspectionResult({
        tenantId: tenant.id,
        gateEventId: gateEvent!.id,
        inspectionItemId: otherTpl.items[0].id,
        actorUserId: officer.id,
        outcome: "PASS",
      }),
    ).rejects.toBeInstanceOf(InspectionItemNotFoundError);
  });

  it("resolving an exception on a gate event that isn't awaiting resolution throws GateEventPreconditionError", async () => {
    const { tenant, requester, officer, site, gate, driver, vehicle } = await baseSetup();
    const movement = await approvedMovement(tenant.id, site.id, vehicle.id, driver.id, requester.id);
    const gateEvent = await startGateEvent({ tenantId: tenant.id, movementAuthorisationId: movement.id, gateId: gate.id, direction: "ENTRY", securityOfficerUserId: officer.id });
    await moveToIdentityPending(tenant.id, gateEvent!.id, officer.id);
    await verifyIdentityForGateEvent(tenant.id, gateEvent!.id, officer.id, "normal-capture");
    await beginVehicleChecks(tenant.id, gateEvent!.id, officer.id);

    // Raise a low-severity exception that does NOT require supervisor approval,
    // then resolve it once — the gate event returns to VEHICLE_CHECKS_IN_PROGRESS,
    // so resolving the same exception again must hit the "already resolved"
    // path, not this precondition — use a fresh exception instead to isolate
    // the "gate event not awaiting resolution" branch by resolving on a gate
    // event already back in VEHICLE_CHECKS_IN_PROGRESS with no exceptions open.
    const exception = await raiseException({
      tenantId: tenant.id,
      gateEventId: gateEvent!.id,
      actorUserId: officer.id,
      description: "Minor cosmetic scratch noted",
      severity: "LOW",
      requiresSupervisorApproval: false,
    });
    await resolveException({ tenantId: tenant.id, exceptionId: exception!.id, actorUserId: officer.id, outcomeAction: "WARNING" });

    const secondException = await prisma.exception.create({
      data: { tenantId: tenant.id, gateEventId: gateEvent!.id, description: "orphan test exception", severity: "LOW", requiresSupervisorApproval: false, raisedByUserId: officer.id },
    });
    // Gate event is VEHICLE_CHECKS_IN_PROGRESS (not EXCEPTION_RAISED/SUPERVISOR_REVIEW)
    // because it was never transitioned for this second exception.
    await expect(
      resolveException({ tenantId: tenant.id, exceptionId: secondException.id, actorUserId: officer.id, outcomeAction: "WARNING" }),
    ).rejects.toBeInstanceOf(GateEventPreconditionError);
  });
});

describe("movement lifecycle follows the trip's two legs, whichever direction goes first", () => {
  async function runLeg(tenantId: string, movementId: string, gateId: string, officerId: string, direction: "ENTRY" | "EXIT") {
    const gateEvent = await startGateEvent({ tenantId, movementAuthorisationId: movementId, gateId, direction, securityOfficerUserId: officerId });
    await moveToIdentityPending(tenantId, gateEvent!.id, officerId);
    await verifyIdentityForGateEvent(tenantId, gateEvent!.id, officerId, "normal-capture");
    await beginVehicleChecks(tenantId, gateEvent!.id, officerId);
    await clearGateEvent({ tenantId, gateEventId: gateEvent!.id, actorUserId: officerId, reason: "Checks passed" });
    const statusAfterClear = (await prisma.movementAuthorisation.findUniqueOrThrow({ where: { id: movementId } })).status;
    await completeGateEvent(tenantId, gateEvent!.id, officerId);
    const statusAfterComplete = (await prisma.movementAuthorisation.findUniqueOrThrow({ where: { id: movementId } })).status;
    return { statusAfterClear, statusAfterComplete };
  }

  it("EXIT departure starts the trip and the ENTRY return completes it", async () => {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);

    const out = await runLeg(setup.tenant.id, movement.id, setup.gate.id, setup.officer.id, "EXIT");
    expect(out.statusAfterClear).toBe("IN_PROGRESS");
    expect(out.statusAfterComplete).toBe("IN_PROGRESS");

    const back = await runLeg(setup.tenant.id, movement.id, setup.gate.id, setup.officer.id, "ENTRY");
    expect(back.statusAfterClear).toBe("IN_PROGRESS");
    expect(back.statusAfterComplete).toBe("COMPLETED");
  });

  it("ENTRY-first (visitor) trips still start on ENTRY and complete on EXIT", async () => {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);

    expect((await runLeg(setup.tenant.id, movement.id, setup.gate.id, setup.officer.id, "ENTRY")).statusAfterClear).toBe("IN_PROGRESS");
    expect((await runLeg(setup.tenant.id, movement.id, setup.gate.id, setup.officer.id, "EXIT")).statusAfterComplete).toBe("COMPLETED");
  });

  it("an in-progress trip cannot start a second leg in the same direction as its departure", async () => {
    const setup = await baseSetup();
    const movement = await approvedMovement(setup.tenant.id, setup.site.id, setup.vehicle.id, setup.driver.id, setup.requester.id);
    await runLeg(setup.tenant.id, movement.id, setup.gate.id, setup.officer.id, "EXIT");

    await expect(
      startGateEvent({ tenantId: setup.tenant.id, movementAuthorisationId: movement.id, gateId: setup.gate.id, direction: "EXIT", securityOfficerUserId: setup.officer.id }),
    ).rejects.toBeInstanceOf(MovementNotApprovedError);
  });
});
