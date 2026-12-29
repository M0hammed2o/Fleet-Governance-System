"use client";

import { useEffect, useState, useCallback, use } from "react";
import Link from "next/link";
import { VideoCaptureRecorder } from "@/components/video-capture-recorder";
import type { CapturedVideoMetadata } from "@/lib/media/video-capture-policy";
import { GateFacialVerification } from "@/components/gate-facial-verification";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, BinaryChoice } from "@/components/ui";
import { EvidenceLink } from "@/components/evidence-link";

interface InspectionItem {
  id: string;
  section: string;
  label: string;
  responseType: "CHECK" | "READING" | "TEXT";
  unit: string | null;
  isRequired: boolean;
  evidenceRequirement: "NEVER" | "ON_PROBLEM" | "ALWAYS";
}

interface DueInspectionItemEntry {
  item: InspectionItem;
  due: boolean;
  lastCompletedAt: string | null;
  nextDueAt: string | null;
}

interface InspectionResult {
  id: string;
  inspectionItemId: string;
  outcome: string;
  readingValue: string | null;
  readingUnit: string | null;
  comment: string | null;
  evidenceMediaAssetId: string | null;
  recordedAt: string;
  inspectionItem: { label: string; section: string; sortOrder: number };
  recordedBy: { name: string };
}

interface ExceptionRow {
  id: string;
  description: string;
  severity: string;
  requiresSupervisorApproval: boolean;
  outcomeAction: string | null;
  resolvedAt: string | null;
  resolutionNotes: string | null;
  raisedBy: { name: string };
  resolvedBy: { name: string } | null;
}

interface GateEventDetail {
  id: string;
  status: string;
  direction: string;
  decision: string | null;
  decisionReason: string | null;
  identityVerificationResult: string | null;
  vehicle: { registrationNumber: string; fleetNumber: string | null };
  trailerVehicle: { registrationNumber: string } | null;
  driver: { id: string; name: string };
  gate: { name: string };
  site: { name: string };
  movementAuthorisation: { referenceCode: string; approvedCargoSummary: string | null; destination: string | null };
  inspectionTemplate: { items: InspectionItem[] } | null;
  // The subset of inspectionTemplate.items actually due for this vehicle on
  // this leg right now (direction + cadence applied server-side) — see
  // inspection-cadence-repository.ts. The officer only ever sees this, not
  // every item the template has ever defined.
  dueInspectionItems: DueInspectionItemEntry[];
  inspectionResults: InspectionResult[];
  exceptions: ExceptionRow[];
}

const SECTION_LABELS: Record<string, string> = {
  DRIVER_AUTHORISATION: "Driver & authorisation",
  VEHICLE_IDENTITY: "Vehicle identity",
  EXTERIOR_CONDITION: "Exterior condition",
  LIGHTS: "Lights",
  TYRES_WHEELS: "Tyres & wheels",
  OPERATIONAL_INFO: "Operational info",
  LOAD_VERIFICATION: "Load verification",
};

const OUTCOME_ACTIONS = [
  "WARNING",
  "MANUAL_REVIEW",
  "SUPERVISOR_APPROVAL",
  "WORKSHOP_LOCKOUT",
  "SECURITY_HOLD",
  "DENIED",
  "CLEARED_WITH_OBSERVATION",
];

/** What was recorded at the gate, kept readable after the event is closed. */
function InspectionRecord({ event }: { event: GateEventDetail }) {
  const results = [...event.inspectionResults].sort((a, b) => a.inspectionItem.sortOrder - b.inspectionItem.sortOrder);
  return (
    <Card>
      <h2 className="text-[15px] font-semibold text-ink">Inspection record</h2>
      <p className="mb-3 text-[12px] text-ink-3">
        {event.identityVerificationResult ? `Identity: ${humanizeStatus(event.identityVerificationResult)}. ` : ""}
        {event.decision ? `Decision: ${humanizeStatus(event.decision)}${event.decisionReason ? ` (${event.decisionReason})` : ""}.` : "No decision yet."}
      </p>
      <ul className="divide-y divide-line-soft">
        {results.map((r) => (
          <li key={r.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-ink">{r.inspectionItem.label}{r.readingValue ? `: ${r.readingValue} ${r.readingUnit ?? ""}` : ""}</p>
              {r.comment && <p className="text-[12px] text-ink-2">{r.comment}</p>}
              <p className="text-[11.5px] text-ink-3">{r.recordedBy.name}, {new Date(r.recordedAt).toLocaleString("en-ZA", { dateStyle: "medium", timeStyle: "short" })}</p>
            </div>
            <div className="flex flex-col items-end gap-1">
              <span className={`text-[12px] font-semibold ${r.outcome === "PASS" ? "text-ok-dark" : r.outcome === "FAIL" ? "text-crit-dark" : "text-ink-3"}`}>{humanizeStatus(r.outcome)}</span>
              {r.evidenceMediaAssetId && <EvidenceLink mediaAssetId={r.evidenceMediaAssetId} />}
            </div>
          </li>
        ))}
      </ul>
      {event.exceptions.length > 0 && (
        <div className="mt-3 border-t border-line-soft pt-3">
          <h3 className="mb-1 text-[13px] font-semibold text-ink">Exceptions</h3>
          {event.exceptions.map((e) => (
            <p key={e.id} className="text-[12.5px] text-ink-2">
              {e.description} · {humanizeStatus(e.severity)} · {e.resolvedAt ? `resolved by ${e.resolvedBy?.name ?? "a supervisor"}${e.resolutionNotes ? `: ${e.resolutionNotes}` : ""}` : "open"}
            </p>
          ))}
        </div>
      )}
    </Card>
  );
}

export default function GateEventPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [event, setEvent] = useState<GateEventDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [capturedImageRef, setCapturedImageRef] = useState("");
  const [manualFallbackId, setManualFallbackId] = useState("");
  const [fallbackReason, setFallbackReason] = useState("");
  const [denyReason, setDenyReason] = useState("");
  const [resolutionNotes, setResolutionNotes] = useState("");
  const [outcomeAction, setOutcomeAction] = useState(OUTCOME_ACTIONS[0]);
  const [itemInputs, setItemInputs] = useState<Record<string, { outcome: string; readingValue: string; comment: string }>>({});
  const [itemFiles, setItemFiles] = useState<Record<string, File | null>>({});
  // Set only when the file for this item came from VideoCaptureRecorder
  // (Phase 8E-006), never for a plain file-picker selection — carries the
  // honestly-reported actual codec/resolution/duration/bitrate/file size so
  // it can be attached as captureMetadata on upload.
  const [itemVideoMetadata, setItemVideoMetadata] = useState<Record<string, CapturedVideoMetadata | null>>({});
  const [itemShowRecorder, setItemShowRecorder] = useState<Record<string, boolean>>({});
  const [uploadingItemId, setUploadingItemId] = useState<string | null>(null);
  const [wrongDriverOpen, setWrongDriverOpen] = useState(false);
  const [wrongDriverObserved, setWrongDriverObserved] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/gate/gate-events/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load gate event");
      setEvent(data.gateEvent);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function call(path: string, body?: object) {
    setError(null);
    setBusy(true);
    try {
      const res = await fetch(path, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body ?? {}),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Action failed");
        return null;
      }
      await load();
      return data;
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <main className="p-8 text-[13px] text-ink-3">Loading…</main>;
  if (!event) return <main className="p-8 text-[13px] text-crit-dark">{error ?? "Gate event not found"}</main>;

  const openException = event.exceptions.find((e) => !e.resolvedAt);
  const resultByItemId = new Map(event.inspectionResults.map((r) => [r.inspectionItemId, r]));

  function itemInput(itemId: string) {
    return itemInputs[itemId] ?? { outcome: "PASS", readingValue: "", comment: "" };
  }

  /**
   * Uploads the selected file (if any) for this inspection item through the
   * secure media-upload endpoint (permission-checked, server-side type/size
   * validated, checksummed) and returns the resulting MediaAsset id to link
   * into the inspection result — not a pasted URL string (Phase 4, see
   * DECISIONS.md D-012).
   */
  async function uploadEvidenceIfSelected(item: InspectionItem): Promise<string | undefined> {
    const file = itemFiles[item.id];
    if (!file) return undefined;

    setUploadingItemId(item.id);
    try {
      const form = new FormData();
      form.append("file", file);
      form.append("ownerType", "GATE_EVENT_INSPECTION_ITEM");
      form.append("ownerId", id);
      // Stable per (gate event, item, file) so re-submitting the same
      // evidence over a flaky connection never creates a duplicate
      // MediaAsset row (EVID-003).
      form.append("idempotencyKey", `${id}:${item.id}:${file.name}:${file.size}`);

      const videoMetadata = itemVideoMetadata[item.id];
      if (videoMetadata) {
        form.append("category", "VEHICLE_INSPECTION_VIDEO");
        form.append("captureMetadata", JSON.stringify(videoMetadata));
      }

      const res = await fetch("/api/media/upload", { method: "POST", body: form });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Evidence upload failed");
        return undefined;
      }
      return data.mediaAsset?.id as string | undefined;
    } finally {
      setUploadingItemId(null);
    }
  }

  async function submitInspectionItem(item: InspectionItem) {
    const input = itemInput(item.id);
    const evidenceMediaAssetId = await uploadEvidenceIfSelected(item);
    await call(`/api/gate/gate-events/${id}/inspection-results`, {
      inspectionItemId: item.id,
      outcome: input.outcome,
      readingValue: input.readingValue || undefined,
      readingUnit: item.unit || undefined,
      comment: input.comment || undefined,
      evidenceMediaAssetId,
    });
  }

  const dueItems = event.dueInspectionItems ?? [];
  const sections = Array.from(new Set(dueItems.map((entry) => entry.item.section)));

  return (
    <main className="min-h-screen bg-canvas p-6">
      <div className="mx-auto max-w-2xl space-y-4">
        <div className="flex items-center justify-between">
          <Link href="/gate" className="text-[13px] text-ink-3 underline">← Back to lookup</Link>
          <span className="rounded-badge bg-chrome-900 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-white">{event.status.replaceAll("_", " ")}</span>
        </div>

        <Card>
          <h1 className="font-mono text-[24px] font-bold text-ink">{event.vehicle.registrationNumber}</h1>
          <p className="text-[13px] text-ink-2">
            {event.driver.name} · {event.direction} · {event.gate.name} ({event.site.name})
          </p>
          <p className="mt-1 font-mono text-[11.5px] text-ink-3">{event.movementAuthorisation.referenceCode}</p>
          {event.trailerVehicle && <p className="text-[13px] text-ink-2">Trailer: <span className="font-mono">{event.trailerVehicle.registrationNumber}</span></p>}
          {event.movementAuthorisation.approvedCargoSummary && (
            <p className="mt-2 text-[13px] text-ink-2">Cargo: {event.movementAuthorisation.approvedCargoSummary}</p>
          )}
        </Card>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}

        {event.status === "INSPECTION_STARTED" && (
          <Button size="gate" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/identity/pending`)}>
            Proceed to identity check
          </Button>
        )}

        {event.status === "IDENTITY_PENDING" && (
          <Card className="space-y-3">
            <h2 className="text-[13px] font-semibold text-ink">Driver identity verification</h2>
            <p className="text-[11.5px] text-ink-3">Last result: {event.identityVerificationResult ? humanizeStatus(event.identityVerificationResult) : "Not yet attempted"}</p>

            <GateFacialVerification gateEventId={id} onVerified={() => load()} />

            <details className="border-t border-line-soft pt-3 text-[11.5px] text-ink-3">
              <summary className="cursor-pointer select-none">Simulated identity check (no facial provider connected)</summary>
              <div className="mt-2 space-y-2">
                <Input
                  value={capturedImageRef}
                  onChange={(e) => setCapturedImageRef(e.target.value)}
                  placeholder="Capture reference (leave blank to simulate a normal capture)"
                />
                <Button
                  variant="secondary"
                  className="w-full"
                  disabled={busy}
                  onClick={() => call(`/api/gate/gate-events/${id}/identity/verify`, { capturedImageRef: capturedImageRef || "capture-ref" })}
                >
                  Run simulated verification
                </Button>
              </div>
            </details>

            <div className="border-t border-line-soft pt-3">
              <p className="mb-2 text-[11.5px] font-medium text-ink-3">If verification fails, request a manual fallback:</p>
              <Input
                className="mb-2"
                value={fallbackReason}
                onChange={(e) => setFallbackReason(e.target.value)}
                placeholder="Reason for manual fallback"
              />
              <Button
                variant="secondary"
                className="w-full"
                disabled={busy || !fallbackReason}
                onClick={async () => {
                  const res = await call(`/api/drivers/${event.driver.id}/facial-verification/manual-fallback`, {
                    reason: fallbackReason,
                    relatedGateEventId: id,
                  });
                  if (res?.fallback?.id) setManualFallbackId(res.fallback.id);
                }}
              >
                Request manual fallback
              </Button>
              {manualFallbackId && (
                <div className="mt-2 space-y-2">
                  <p className="text-[11.5px] text-ink-3">
                    Fallback request <span className="font-mono">{manualFallbackId}</span> submitted — once a
                    supervisor approves it, confirm below.
                  </p>
                  <Button
                    variant="primary"
                    className="w-full"
                    disabled={busy}
                    onClick={() => call(`/api/gate/gate-events/${id}/identity/manual-verified`, { manualFallbackId })}
                  >
                    Confirm identity via approved manual fallback
                  </Button>
                </div>
              )}
            </div>
          </Card>
        )}

        {event.status === "IDENTITY_VERIFIED" && (
          <Button size="gate" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/vehicle-checks/start`)}>
            Begin guided vehicle inspection
          </Button>
        )}

        {/* Explicit wrong-driver action. Available in exactly the states the gate event can
            move to EXCEPTION_RAISED from. The server files it CRITICAL, supervisor-required
            and escalated — the officer who reports it cannot then resolve or clear it. */}
        {(event.status === "IDENTITY_PENDING" || event.status === "VEHICLE_CHECKS_IN_PROGRESS") && (
          wrongDriverOpen ? (
            <div className="space-y-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-lg">
              <h2 className="text-[13px] font-semibold text-crit-dark">Wrong driver at the gate</h2>
              <p className="text-[13px] text-crit-dark">
                The approved driver for {event.movementAuthorisation.referenceCode} is {event.driver.name}.
                Reporting this raises a critical exception and holds the vehicle for a supervisor.
                You will not be able to clear it yourself.
              </p>
              <Input
                value={wrongDriverObserved}
                onChange={(e) => setWrongDriverObserved(e.target.value)}
                placeholder="Who is at the gate? Name and employee/ID number given, or that they would not identify themselves"
              />
              <div className="flex gap-2">
                <Button
                  variant="destructive-primary"
                  size="gate"
                  disabled={busy || wrongDriverObserved.trim().length < 3}
                  onClick={async () => {
                    const result = await call(`/api/gate/gate-events/${id}/driver-mismatch`, {
                      observedDriverDetails: wrongDriverObserved.trim(),
                    });
                    if (result) {
                      setWrongDriverOpen(false);
                      setWrongDriverObserved("");
                    }
                  }}
                >
                  Report and hold for supervisor
                </Button>
                <Button variant="secondary" size="gate" disabled={busy} onClick={() => setWrongDriverOpen(false)}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="destructive-secondary" size="gate" disabled={busy} onClick={() => setWrongDriverOpen(true)}>
              Wrong driver at the gate
            </Button>
          )
        )}

        {event.status === "VEHICLE_CHECKS_IN_PROGRESS" && event.inspectionTemplate && (
          <div className="space-y-4">
            {dueItems.length === 0 && (
              <Card><p className="text-[13px] text-ink-2">Nothing is due for this vehicle on this leg right now.</p></Card>
            )}
            {sections.map((section) => (
              <Card key={section}>
                <h3 className="mb-3 text-[13px] font-semibold text-ink">{SECTION_LABELS[section] ?? section}</h3>
                <div className="space-y-3">
                  {dueItems.filter((entry) => entry.item.section === section).map(({ item, lastCompletedAt, nextDueAt }) => {
                    const existing = resultByItemId.get(item.id);
                    const input = itemInput(item.id);
                    return (
                      <div key={item.id} className="border-b border-line-soft pb-3 last:border-0">
                        <div className="flex items-center justify-between">
                          <span className="text-[13px] text-ink-2">{item.label}</span>
                          {existing && (
                            <span
                              className={`text-[12px] font-semibold ${existing.outcome === "PASS" ? "text-ok-dark" : existing.outcome === "FAIL" ? "text-crit-dark" : "text-ink-3"}`}
                            >
                              {humanizeStatus(existing.outcome)}
                            </span>
                          )}
                        </div>
                        {(lastCompletedAt || nextDueAt) && (
                          <p className="mt-0.5 text-[11px] text-ink-3">
                            {lastCompletedAt && `Last completed ${new Date(lastCompletedAt).toLocaleDateString()}`}
                            {lastCompletedAt && nextDueAt && " · "}
                            {nextDueAt && `Next due ${new Date(nextDueAt).toLocaleDateString()}`}
                          </p>
                        )}
                        <div className="mt-2 flex flex-wrap items-center gap-2">
                          <div className="w-[140px]">
                            <BinaryChoice
                              name={item.label}
                              value={input.outcome === "PASS" ? true : input.outcome === "FAIL" ? false : null}
                              onChange={(ok) =>
                                setItemInputs((s) => ({ ...s, [item.id]: { ...input, outcome: ok ? "PASS" : "FAIL" } }))
                              }
                            />
                          </div>
                          {(input.outcome === "NOT_APPLICABLE" || input.outcome === "UNABLE_TO_VERIFY") && (
                            <span className="text-[11px] font-semibold text-ink-3">{humanizeStatus(input.outcome)}</span>
                          )}
                          <button
                            type="button"
                            className="text-[11px] font-medium text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink-2"
                            onClick={() =>
                              setItemInputs((s) => ({
                                ...s,
                                [item.id]: {
                                  ...input,
                                  outcome: input.outcome === "NOT_APPLICABLE" ? "PASS" : "NOT_APPLICABLE",
                                },
                              }))
                            }
                          >
                            N/A
                          </button>
                          <button
                            type="button"
                            className="text-[11px] font-medium text-ink-3 underline decoration-dotted underline-offset-2 hover:text-ink-2"
                            onClick={() =>
                              setItemInputs((s) => ({
                                ...s,
                                [item.id]: {
                                  ...input,
                                  outcome: input.outcome === "UNABLE_TO_VERIFY" ? "PASS" : "UNABLE_TO_VERIFY",
                                },
                              }))
                            }
                          >
                            Can&apos;t verify
                          </button>
                          {item.responseType === "READING" && (
                            <Input
                              className="w-24"
                              value={input.readingValue}
                              onChange={(e) => setItemInputs((s) => ({ ...s, [item.id]: { ...input, readingValue: e.target.value } }))}
                              placeholder={item.unit ?? "value"}
                            />
                          )}
                          <Input
                            className="min-w-[120px] flex-1"
                            value={input.comment}
                            onChange={(e) => setItemInputs((s) => ({ ...s, [item.id]: { ...input, comment: e.target.value } }))}
                            placeholder="Comment (optional)"
                          />
                          <Button
                            size="sm"
                            disabled={busy || uploadingItemId === item.id}
                            onClick={() => submitInspectionItem(item)}
                          >
                            {uploadingItemId === item.id ? "Uploading…" : "Save"}
                          </Button>
                        </div>
                        {(item.evidenceRequirement === "ALWAYS" || (item.evidenceRequirement === "ON_PROBLEM" && input.outcome === "FAIL")) && (
                          <p className="mt-2 text-[11px] font-semibold text-warn-dark">Evidence required for this outcome</p>
                        )}
                        <div className="mt-2 flex items-center gap-2">
                          <input
                            type="file"
                            accept="image/*,video/*"
                            onChange={(e) => {
                              setItemFiles((s) => ({ ...s, [item.id]: e.target.files?.[0] ?? null }));
                              setItemVideoMetadata((s) => ({ ...s, [item.id]: null }));
                            }}
                            className="max-w-55 text-[11.5px] text-ink-3"
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => setItemShowRecorder((s) => ({ ...s, [item.id]: !s[item.id] }))}
                          >
                            {itemShowRecorder[item.id] ? "Hide camera" : "Record video"}
                          </Button>
                          {itemFiles[item.id] && (
                            <span className="text-[11.5px] text-ok-dark">
                              {itemFiles[item.id]!.name} selected — will upload when you Save
                            </span>
                          )}
                          {existing?.evidenceMediaAssetId && (
                            <Button
                              type="button"
                              variant="link"
                              size="sm"
                              onClick={async () => {
                                const res = await fetch(`/api/media/${existing.evidenceMediaAssetId}`);
                                const data = await res.json();
                                if (res.ok && data.url) window.open(data.url, "_blank", "noopener,noreferrer");
                                else setError(data.error ?? "Could not load evidence");
                              }}
                            >
                              View evidence
                            </Button>
                          )}
                        </div>
                        {itemShowRecorder[item.id] && (
                          <div className="mt-2">
                            <VideoCaptureRecorder
                              fileName={`inspection-${item.id}`}
                              onCaptured={(file, metadata) => {
                                setItemFiles((s) => ({ ...s, [item.id]: file }));
                                setItemVideoMetadata((s) => ({ ...s, [item.id]: metadata }));
                                setItemShowRecorder((s) => ({ ...s, [item.id]: false }));
                              }}
                            />
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </Card>
            ))}

            <div className="flex gap-2">
              <Button variant="primary" size="gate" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/clear`)}>
                Clear vehicle
              </Button>
              <Button variant="destructive-primary" size="gate" disabled={busy || !denyReason} onClick={() => call(`/api/gate/gate-events/${id}/deny`, { reason: denyReason })}>
                Deny vehicle
              </Button>
            </div>
            <Input
              value={denyReason}
              onChange={(e) => setDenyReason(e.target.value)}
              placeholder="Reason (required to deny)"
            />
          </div>
        )}

        {(event.status === "EXCEPTION_RAISED" || event.status === "SUPERVISOR_REVIEW") && openException && (
          <div className="space-y-3 rounded-panel border-l-[3px] border-l-warn-strong bg-warn-tint p-lg">
            <h2 className="text-[13px] font-semibold text-warn-dark">Open exception</h2>
            <p className="text-[13px] text-warn-dark">{openException.description}</p>
            <p className="text-[11.5px] text-warn-dark">
              Severity: {humanizeStatus(openException.severity)} · Raised by {openException.raisedBy.name}
              {openException.requiresSupervisorApproval ? " · Requires supervisor approval" : ""}
            </p>

            {event.status === "EXCEPTION_RAISED" && openException.requiresSupervisorApproval && (
              <Button variant="secondary" className="w-full" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/escalate`)}>
                Escalate to supervisor
              </Button>
            )}

            <div className="border-t border-warn-line pt-3">
              <p className="mb-2 text-[11.5px] font-medium text-warn-dark">
                Resolve (requires supervisor / exception approval permission — a gate officer resolving
                their own serious exception will be rejected):
              </p>
              <Select
                className="mb-2"
                value={outcomeAction}
                onChange={(e) => setOutcomeAction(e.target.value)}
              >
                {OUTCOME_ACTIONS.map((a) => (
                  <option key={a} value={a}>{humanizeStatus(a)}</option>
                ))}
              </Select>
              <Input
                className="mb-2"
                value={resolutionNotes}
                onChange={(e) => setResolutionNotes(e.target.value)}
                placeholder="Resolution notes"
              />
              <Button variant="primary" className="w-full" disabled={busy} onClick={() => call(`/api/gate/exceptions/${openException.id}/resolve`, { outcomeAction, resolutionNotes })}>
                Resolve exception
              </Button>
            </div>
          </div>
        )}

        {(event.status === "CLEARED" || event.status === "DENIED") && (
          <div className="overflow-hidden rounded-panel">
            <div className={`p-lg text-center text-white ${event.decision === "CLEARED" ? "bg-ok-strong" : "bg-crit-strong"}`}>
              <p className="text-[24px] font-bold uppercase tracking-wide">
                {event.direction === "ENTRY" ? (event.decision === "CLEARED" ? "Cleared for entry" : "Entry blocked") : event.decision === "CLEARED" ? "Cleared for departure" : "Departure blocked"}
              </p>
              {event.decisionReason && <p className="mt-1 text-[13px] text-white/90">{event.decisionReason}</p>}
            </div>
            <Card className="rounded-t-none border-t-0">
              <Button variant="primary" size="lg" className="w-full" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/complete`)}>
                Complete gate event
              </Button>
            </Card>
          </div>
        )}

        {(event.status === "COMPLETED" || event.status === "CANCELLED") && (
          <Card className="text-center">
            <p className="text-[15px] font-semibold text-ink">Gate event {event.status.toLowerCase()}</p>
            <Link href="/gate" className="mt-3 inline-block text-[13px] text-ink-3 underline">Back to lookup</Link>
          </Card>
        )}

        {event.status !== "VEHICLE_CHECKS_IN_PROGRESS" && event.inspectionResults.length > 0 && <InspectionRecord event={event} />}

        {!["COMPLETED", "CANCELLED"].includes(event.status) && (
          <Button variant="tertiary" className="w-full" disabled={busy} onClick={() => call(`/api/gate/gate-events/${id}/cancel`, { reason: "Cancelled by officer" })}>
            Cancel gate event
          </Button>
        )}
      </div>
    </main>
  );
}
