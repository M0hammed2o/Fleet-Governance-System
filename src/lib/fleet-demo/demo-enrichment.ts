import type { ComplianceDocumentType, Prisma, PrismaClient } from "../../generated/prisma/client";
import type { AuthenticatedSession } from "../auth/session";
import { calculateAnalyticsForTenant } from "../repositories/analytics-calculation-repository";
import { addInvestigationNote, assignInvestigator, beginInvestigation, closeInvestigationCase, createInvestigationCase, createInvestigationTask, submitInvestigationCase, triageInvestigationCase } from "../repositories/investigation-case-repository";
import { linkEvidenceFromMediaAsset } from "../repositories/investigation-evidence-repository";
import { approveInvestigationFinding, createInvestigationFinding, submitFindingForApproval } from "../repositories/investigation-finding-repository";
import { referExceptionToInvestigation } from "../repositories/investigation-referral-repository";
import { sealEvidence, simulatedDocument, vehicleEvidence } from "./demo-artwork";
import { storeDemoMedia } from "./demo-media";

/**
 * Adds what the base demo seeds leave out: compliance and service records with attached files,
 * inspection evidence, investigation cases and calculated risk indicators.
 *
 * Cases and indicators are created by the application's own services, acting as the demo users,
 * so permissions, separation of duties, chronology and audit entries are the real ones.
 */
const DAY = 86_400_000;
const EVIDENCE_EVENTS = 40;
const EVIDENCE_EXCEPTIONS = 30;

export interface EnrichmentTarget {
  tenantId: string;
  /** Emails of the demo users who act. */
  actors: { gate: string; supervisor: string; fleet: string; auditor: string };
}
export interface EnrichmentSummary { documentsCreated: number; documentFiles: number; evidencePhotos: number; investigations: number; indicators: number }

async function sessionFor(prisma: PrismaClient, tenantId: string, email: string): Promise<AuthenticatedSession> {
  const user = await prisma.user.findFirstOrThrow({ where: { tenantId, email }, include: { role: true, tenant: true } });
  return { sessionId: "demo-seed", tenantId, userId: user.id, roleId: user.roleId, roleName: user.role.name, userStatus: user.status, tenantStatus: user.tenant.status };
}

async function inBatches<T>(items: T[], size: number, work: (item: T) => Promise<unknown>) {
  for (let i = 0; i < items.length; i += size) await Promise.all(items.slice(i, i + size).map(work));
}

/** Compliance and service records for tenants whose seed created none. */
async function ensureDocuments(prisma: PrismaClient, tenantId: string, verifierId: string, now: Date): Promise<number> {
  if ((await prisma.complianceDocument.count({ where: { tenantId } })) > 0) return 0;
  const [vehicles, drivers] = await Promise.all([prisma.vehicle.findMany({ where: { tenantId }, orderBy: { fleetNumber: "asc" } }), prisma.driver.findMany({ where: { tenantId }, orderBy: { employeeNumber: "asc" } })]);
  const rows: Prisma.ComplianceDocumentCreateManyInput[] = [];
  const add = (owner: { vehicleId: string } | { driverId: string }, key: string, documentType: ComplianceDocumentType, documentNumber: string | null, issueDate: Date | null, expiryDate: Date | null, issuer: string, notes: string) =>
    rows.push({ id: `${tenantId}-doc-${key}-${documentType}`, tenantId, ownerType: "vehicleId" in owner ? "VEHICLE" : "DRIVER", ...owner, documentType, documentNumber, issueDate, expiryDate, issuer, notes, verificationStatus: "VERIFIED", verifiedById: verifierId, verifiedAt: new Date(Math.min(now.getTime(), (issueDate ?? now).getTime() + DAY)) });
  const yearBefore = (date: Date) => new Date(date.getTime() - 365 * DAY);
  vehicles.forEach((v, i) => {
    const note = "Simulated document record.";
    if (v.licenceDiscExpiry) add({ vehicleId: v.id }, v.id, "VEHICLE_LICENCE", `SIM-LIC-${v.fleetNumber}`, yearBefore(v.licenceDiscExpiry), v.licenceDiscExpiry, "Fictional licensing office", note);
    if (v.roadworthyExpiry) add({ vehicleId: v.id }, v.id, "ROADWORTHY_CERTIFICATE", `SIM-RWC-${v.fleetNumber}`, yearBefore(v.roadworthyExpiry), v.roadworthyExpiry, "Fictional testing station", note);
    if (v.insuranceExpiry) add({ vehicleId: v.id }, v.id, "INSURANCE", `SIM-INS-${v.fleetNumber}`, yearBefore(v.insuranceExpiry), v.insuranceExpiry, "Fictional insurer", note);
    [[210, "Major service: oils, filters, brakes inspected", 14_000], [35 + i * 3, "Minor service: oil and filter change", 1_500]].forEach(([daysAgo, work, km], n) =>
      add({ vehicleId: v.id }, `${v.id}-svc${n + 1}`, "SERVICE_INVOICE", `SIM-SVC-${v.fleetNumber}-${n + 1}`, new Date(now.getTime() - (daysAgo as number) * DAY), null, "Fictional workshop", `Simulated service record: ${work}, at ${Math.max(500, (v.odometerReading ?? 0) - (km as number)).toLocaleString("en-ZA")} km. Amounts are not modelled.`));
  });
  for (const d of drivers) {
    if (d.licenceExpiry) add({ driverId: d.id }, d.id, "DRIVER_LICENCE", d.licenceNumber, d.licenceIssueDate, d.licenceExpiry, "Fictional licensing office", "Simulated document record.");
    if (d.pdpExpiry) add({ driverId: d.id }, d.id, "PDP", d.pdpNumber, new Date(d.pdpExpiry.getTime() - 730 * DAY), d.pdpExpiry, "Fictional licensing office", "Simulated document record.");
  }
  await prisma.complianceDocument.createMany({ data: rows });
  return rows.length;
}

const TITLES: Partial<Record<ComplianceDocumentType, string>> = { DRIVER_LICENCE: "Driver licence record", PDP: "Professional driving permit record", VEHICLE_LICENCE: "Vehicle licence disc record", ROADWORTHY_CERTIFICATE: "Roadworthy certificate record", INSURANCE: "Insurance cover record", SERVICE_INVOICE: "Workshop service record" };

/** Attaches a file to every document that is expired or due, and to the newest service records. */
async function attachDocumentFiles(prisma: PrismaClient, tenantId: string, uploaderId: string, now: Date): Promise<number> {
  const include = { vehicle: { select: { fleetNumber: true, registrationNumber: true, make: true, model: true } }, driver: { select: { name: true, employeeNumber: true } } } as const;
  const [due, services] = await Promise.all([
    prisma.complianceDocument.findMany({ where: { tenantId, attachmentMediaAssetId: null, expiryDate: { lte: new Date(now.getTime() + 60 * DAY) } }, include, orderBy: { expiryDate: "asc" }, take: 40 }),
    prisma.complianceDocument.findMany({ where: { tenantId, attachmentMediaAssetId: null, documentType: "SERVICE_INVOICE" }, include, orderBy: { issueDate: "desc" }, take: 20 }),
  ]);
  const day = (d: Date | null) => (d ? d.toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg", day: "2-digit", month: "long", year: "numeric" }) : "Not applicable");
  const documents = [...due, ...services];
  await inBatches(documents, 4, async (document) => {
    const owner = document.vehicle ? `${document.vehicle.fleetNumber}, ${document.vehicle.registrationNumber} (${document.vehicle.make} ${document.vehicle.model})` : `${document.driver?.name} (${document.driver?.employeeNumber})`;
    const notes = (document.notes ?? "").replace(" (no attachment)", "");
    const data = await simulatedDocument(TITLES[document.documentType] ?? "Compliance record", [["Record holder", owner], ["Reference", document.documentNumber ?? "Not recorded"], ["Issued by", document.issuer ?? "Not recorded"], ["Issue date", day(document.issueDate)], ["Expiry date", day(document.expiryDate)], ["Notes", notes || "None"]], now);
    const asset = await storeDemoMedia(prisma, { id: `${document.id}-file`, tenantId, ownerType: "COMPLIANCE_DOCUMENT", ownerId: document.id, category: "OTHER_DOCUMENT", capturedByUserId: uploaderId, capturedAt: document.issueDate ?? now, fileName: `${document.documentNumber ?? document.id}.pdf`.replaceAll(/[^\w.-]+/g, "-"), contentType: "application/pdf", data, metadata: { generated: true } });
    await prisma.complianceDocument.update({ where: { id: document.id }, data: { attachmentMediaAssetId: asset.id, notes } });
  });
  return documents.length;
}

/** Photographs (generated, labelled) for reported problems and for the newest gate inspections. */
async function attachInspectionEvidence(prisma: PrismaClient, tenantId: string): Promise<number> {
  const include = { inspectionItem: { select: { section: true, label: true } }, gateEvent: { include: { vehicle: true, gate: { select: { name: true } }, movementAuthorisation: { select: { sealOrContainerReference: true, referenceCode: true } } } } } as const;
  const failures = await prisma.gateEventInspectionItem.findMany({ where: { tenantId, outcome: "FAIL", evidenceMediaAssetId: null }, include, orderBy: { recordedAt: "desc" }, take: EVIDENCE_EXCEPTIONS });
  const events = await prisma.gateEvent.findMany({ where: { tenantId, startedAt: { not: null } }, orderBy: { startedAt: "desc" }, take: EVIDENCE_EVENTS, select: { id: true } });
  const routine = await prisma.gateEventInspectionItem.findMany({ where: { tenantId, outcome: "PASS", evidenceMediaAssetId: null, gateEventId: { in: events.map((e) => e.id) }, inspectionItem: { section: { in: ["EXTERIOR_CONDITION", "LOAD_VERIFICATION"] } } }, include });
  const results = [...failures, ...routine];
  await inBatches(results, 4, async (result) => {
    const { gateEvent: event, inspectionItem: item } = result;
    const seal = event.movementAuthorisation.sealOrContainerReference;
    const isSeal = item.section === "LOAD_VERIFICATION";
    if (isSeal && !seal) return;
    const failed = result.outcome === "FAIL";
    const when = result.recordedAt.toLocaleString("en-ZA", { timeZone: "Africa/Johannesburg", dateStyle: "medium", timeStyle: "short" });
    const caption = { title: failed ? "Reported problem" : isSeal ? "Load and seal check" : "Vehicle condition check", lines: [`${event.vehicle.fleetNumber} · ${event.vehicle.registrationNumber} · ${failed ? `Failed check: ${item.section.toLowerCase().replaceAll("_", " ")}` : item.label}`, `${event.gate.name} · ${event.direction === "EXIT" ? "Departure" : "Return"} · ${when} · ${event.movementAuthorisation.referenceCode}`] as [string, string] };
    const data = isSeal ? await sealEvidence(failed ? `${seal!.slice(0, -2)}00` : seal!, caption, !failed) : await vehicleEvidence(event.vehicle, caption, failed);
    const asset = await storeDemoMedia(prisma, { id: `${result.id}-photo`, tenantId, ownerType: "GATE_EVENT_INSPECTION_ITEM", ownerId: event.id, category: isSeal ? "CARGO_EVIDENCE" : failed ? "DAMAGE_EVIDENCE" : "VEHICLE_INSPECTION_PHOTO", capturedByUserId: result.recordedByUserId, capturedAt: result.recordedAt, fileName: `${event.vehicle.fleetNumber}-${isSeal ? "seal" : failed ? "damage" : "condition"}.jpg`, contentType: "image/jpeg", data, metadata: { generated: true } });
    await prisma.gateEventInspectionItem.update({ where: { id: result.id }, data: { evidenceMediaAssetId: asset.id } });
  });
  return prisma.mediaAsset.count({ where: { tenantId, ownerType: "GATE_EVENT_INSPECTION_ITEM" } });
}

async function openInvestigations(prisma: PrismaClient, target: EnrichmentTarget, now: Date): Promise<number> {
  const { tenantId, actors } = target;
  const [gate, supervisor, auditor] = await Promise.all([actors.gate, actors.supervisor, actors.auditor].map((email) => sessionFor(prisma, tenantId, email)));
  const incidents = await prisma.exception.findMany({ where: { tenantId, severity: "HIGH", inspectionResult: { evidenceMediaAssetId: { not: null } } }, include: { inspectionResult: true, vehicle: true }, orderBy: { raisedAt: "desc" }, take: 3 });
  let opened = 0;

  // The newest incident is under active investigation.
  const [current, previous] = incidents;
  if (current) {
    const subject = `${current.vehicle?.fleetNumber} ${current.vehicle?.registrationNumber}`;
    const { investigationCase: active } = await referExceptionToInvestigation(gate, current.id, { title: `Gate incident: ${subject} (simulated)`, category: "SAFETY", priority: "HIGH", caseOwnerUserId: auditor.userId });
    await submitInvestigationCase(auditor, active.id);
    await triageInvestigationCase(auditor, active.id, { category: "SAFETY", priority: "HIGH" });
    await assignInvestigator(auditor, active.id, auditor.userId);
    await beginInvestigation(auditor, active.id);
    await linkEvidenceFromMediaAsset(auditor, active.id, { mediaAssetId: current.inspectionResult!.evidenceMediaAssetId!, description: "Gate inspection photograph (simulated)", sourceRecordType: "GateEvent", sourceRecordId: current.gateEventId, relevance: "Shows the condition recorded by the gate officer." });
    await addInvestigationNote(auditor, active.id, { noteType: "ANALYSIS", content: "Departure checklist for this trip recorded no matching problem, so the change happened between gate-out and return. Driver statement requested (simulated)." });
    await createInvestigationTask(auditor, active.id, { description: "Obtain the driver's written statement and the workshop's assessment", assignedToUserId: supervisor.userId, dueDate: new Date(now.getTime() + 3 * DAY) });
    opened += 1;
  }
  // An earlier one went through finding, separate approval and closure.
  if (previous) {
    const { investigationCase: closed } = await referExceptionToInvestigation(gate, previous.id, { title: `Gate incident: ${previous.vehicle?.fleetNumber} ${previous.vehicle?.registrationNumber} (simulated)`, category: "SAFETY", priority: "MEDIUM", caseOwnerUserId: auditor.userId });
    await submitInvestigationCase(auditor, closed.id);
    await triageInvestigationCase(auditor, closed.id, { category: "SAFETY", priority: "MEDIUM" });
    await assignInvestigator(auditor, closed.id, auditor.userId);
    await beginInvestigation(auditor, closed.id);
    await linkEvidenceFromMediaAsset(auditor, closed.id, { mediaAssetId: previous.inspectionResult!.evidenceMediaAssetId!, description: "Gate inspection photograph (simulated)", sourceRecordType: "GateEvent", sourceRecordId: previous.gateEventId });
    const finding = await createInvestigationFinding(auditor, closed.id, { executiveSummary: "The reported problem is confirmed by the gate inspection record (simulated).", detailedFindings: "The inspection photograph, the officer's checklist and the workshop record agree. No sign of misconduct (simulated).", evidenceRelied: "Gate inspection photograph; departure and return checklists.", outcome: "SUBSTANTIATED", recommendations: "Repeat the pre-trip briefing on walk-around checks.", correctiveActions: "Repair booked and confirmed at the next gate inspection.", controlWeaknesses: null });
    await submitFindingForApproval(auditor, closed.id, finding.id);
    await approveInvestigationFinding(supervisor, closed.id, finding.id, "Evidence is consistent (simulated).");
    await closeInvestigationCase(supervisor, closed.id, { approvedFindingId: finding.id });
    opened += 1;
  }
  // A concern raised directly by the auditor, still in triage.
  const cargoTrip = await prisma.movementAuthorisation.findFirst({ where: { tenantId, status: "COMPLETED", sealOrContainerReference: { not: null } }, orderBy: { updatedAt: "desc" }, include: { vehicle: true } });
  if (cargoTrip) {
    const concern = await createInvestigationCase(auditor, { title: `Cargo paperwork query: ${cargoTrip.referenceCode} (simulated)`, description: `Delivery note quantity for ${cargoTrip.vehicle.fleetNumber} differs from the approved cargo (${cargoTrip.approvedCargoSummary}). Simulated demonstration concern.`, source: "CARGO_LOAD_DISCREPANCY", category: "DATA_INTEGRITY", priority: "MEDIUM", caseOwnerUserId: auditor.userId });
    await submitInvestigationCase(auditor, concern.id);
    opened += 1;
  }
  return opened;
}

export async function enrichDemoTenant(prisma: PrismaClient, target: EnrichmentTarget, now = new Date(), log: (message: string) => void = () => undefined): Promise<EnrichmentSummary> {
  const fleet = await sessionFor(prisma, target.tenantId, target.actors.fleet);
  log("Compliance and service records…");
  const documentsCreated = await ensureDocuments(prisma, target.tenantId, fleet.userId, now);
  const documentFiles = await attachDocumentFiles(prisma, target.tenantId, fleet.userId, now);
  log("Inspection evidence…");
  const evidencePhotos = await attachInspectionEvidence(prisma, target.tenantId);
  log("Investigation cases…");
  const investigations = await openInvestigations(prisma, target, now);
  log("Risk indicators…");
  await calculateAnalyticsForTenant(target.tenantId, now);
  const indicators = await prisma.analyticsIndicator.count({ where: { tenantId: target.tenantId } });
  return { documentsCreated, documentFiles, evidencePhotos, investigations, indicators };
}
