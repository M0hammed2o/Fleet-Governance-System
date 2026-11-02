"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { ComplianceDocumentsPanel, type ComplianceDocument } from "@/components/compliance-documents-panel";
import { DriverFacialEnrolmentCapture } from "@/components/driver-facial-enrolment";
import { PrivateProfileUpload } from "@/components/private-profile-upload";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, StatusBadge, Tabs, TabPanel } from "@/components/ui";
import type { StatusKey } from "@/components/ui";

interface Driver {
  id: string;
  name: string;
  employeeNumber: string | null;
  identityReference: string | null;
  status: "ACTIVE" | "SUSPENDED" | "BLACKLISTED";
  licenceNumber: string | null;
  licenceClass: string | null;
  licenceIssueDate: string | null;
  licenceExpiry: string | null;
  pdpNumber: string | null;
  pdpStatus: string;
  pdpExpiry: string | null;
  restrictions: string | null;
  contactPhone: string | null;
  contactEmail: string | null;
  department: string | null;
  notes: string | null;
  portraitMediaAssetId: string | null;
}

interface Rating { score: number; status: "GOOD_STANDING" | "REVIEW_REQUIRED" | "SERIOUS_ATTENTION"; label: string; ruleVersion: string; calculatedAt: string; disclaimer: string; factors: Array<{ code: string; label: string; impact: number; kind: string; action: string | null }> }
interface Assignment { id: string; status: string; effectiveFrom: string; effectiveTo: string | null; reason: string; vehicle: { id: string; registrationNumber: string; fleetNumber: string | null; category: string }; assignedBy: { name: string } }

interface ManualFallback {
  id: string;
  reason: string;
  status: "PENDING" | "APPROVED" | "DENIED";
  requestedAt: string;
  resolvedAt: string | null;
}

interface BiometricDeletionRequest {
  id: string;
  reason: string;
  status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "IN_RECOVERY" | "COMPLETED" | "CANCELLED";
  initiatedAt: string;
  recoveryExpiresAt: string | null;
  completedAt: string | null;
}

const RATING_STATUS_KEY: Record<Rating["status"], StatusKey> = {
  GOOD_STANDING: "ratingGood",
  REVIEW_REQUIRED: "ratingReview",
  SERIOUS_ATTENTION: "ratingSerious",
};
const DRIVER_STATUS_KEY: Record<Driver["status"], StatusKey> = {
  ACTIVE: "active",
  SUSPENDED: "inactive",
  BLACKLISTED: "critical",
};
const TAB_KEYS = ["overview", "assignment", "documents", "movements", "biometric", "history"] as const;
type TabKey = (typeof TAB_KEYS)[number];

export function DriverDetailClient({ id }: { id: string }) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [driver, setDriver] = useState<Driver | null>(null);
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => { queueMicrotask(() => setNow(Date.now())); }, []);
  const [documents, setDocuments] = useState<ComplianceDocument[]>([]);
  const [fallbacks, setFallbacks] = useState<ManualFallback[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [verifyResult, setVerifyResult] = useState<string | null>(null);
  const [fallbackReason, setFallbackReason] = useState("");
  const [enrolmentStatus, setEnrolmentStatus] = useState<{ enrolled: boolean; templateVersion: string | null; enrolledAt: string | null } | null>(null);
  const [enrolmentHistory, setEnrolmentHistory] = useState<Array<{ id: string; status: string; enrolledAt: string; revokedAt: string | null; revokedReason: string | null }>>([]);
  const [showEnrolmentCapture, setShowEnrolmentCapture] = useState(false);
  const [revokeReason, setRevokeReason] = useState("");
  const [deletionReason, setDeletionReason] = useState("");
  const [deletionRequests, setDeletionRequests] = useState<BiometricDeletionRequest[]>([]);
  const [rating, setRating] = useState<Rating | null>(null);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [gateActivity, setGateActivity] = useState<Array<{ id: string; status: string; direction: string; decision: string | null; createdAt: string; vehicle: { id: string; registrationNumber: string }; gate: { name: string }; exceptions: Array<{ id: string; severity: string; description: string; resolvedAt: string | null }> }>>([]);
  const [auditHistory, setAuditHistory] = useState<Array<{ id: string; timestamp: string; action: string; reason: string | null; user: { name: string } | null }>>([]);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/drivers/${id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load driver");
      setDriver(data.driver);
      setDocuments(data.documents);
      setFallbacks(data.manualFallbacks);
      setRating(data.rating);
      setAssignments(data.assignments ?? []);
      setGateActivity(data.gateActivity ?? []);
      setAuditHistory(data.auditHistory ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [id]);

  const loadEnrolment = useCallback(async () => {
    // A restricted permission (facialTemplate:VIEW) — a caller without it
    // simply doesn't see this section, not a page-load failure.
    const res = await fetch(`/api/drivers/${id}/facial-enrolment`);
    if (!res.ok) return;
    const data = await res.json();
    setEnrolmentStatus(data.status);
    setEnrolmentHistory(data.history);
    const deletionRes = await fetch(`/api/drivers/${id}/facial-enrolment/deletion`);
    if (deletionRes.ok) {
      const deletionData = await deletionRes.json();
      setDeletionRequests(deletionData.requests);
    }
  }, [id]);

  useEffect(() => {
    // /api/drivers/[id] alone runs 7 parallel queries internally; loading it
    // and the facial-enrolment panel at the same time on mount pushed this
    // page's peak concurrent database-connection demand over the pool limit.
    // Sequencing them keeps the peak well under it.
    queueMicrotask(async () => {
      await load();
      await loadEnrolment();
    });
  }, [load, loadEnrolment]);

  async function revokeEnrolment() {
    if (!revokeReason.trim()) return;
    const res = await fetch(`/api/drivers/${id}/facial-enrolment`, {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: revokeReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not revoke enrolment");
      return;
    }
    setRevokeReason("");
    await loadEnrolment();
  }

  async function requestTemplateDeletion(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    const res = await fetch(`/api/drivers/${id}/facial-enrolment/deletion`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: deletionReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not request biometric deletion");
      return;
    }
    setDeletionReason("");
    await loadEnrolment();
  }

  async function decideTemplateDeletion(requestId: string, action: "APPROVE" | "COMPLETE") {
    setError(null);
    const res = await fetch(`/api/drivers/${id}/facial-enrolment/deletion`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ requestId, action }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Could not update biometric deletion");
      return;
    }
    await loadEnrolment();
  }

  async function setStatus(status: "ACTIVE" | "SUSPENDED" | "BLACKLISTED") {
    if (status === "BLACKLISTED" && !window.confirm("Blacklist this driver? They will be blocked from all future gate activity until reactivated.")) return;
    setError(null);
    const res = await fetch(`/api/drivers/${id}/status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to update status");
      return;
    }
    await load();
  }

  async function runMockVerification(force?: string) {
    setError(null);
    setVerifyResult(null);
    const res = await fetch(`/api/drivers/${id}/facial-verification/mock-verify`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ capturedImageRef: force ? `dev-capture-${force}` : "dev-capture-normal" }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Verification failed");
      return;
    }
    setVerifyResult(`${data.outcome.result}${data.outcome.failureReason ? ` — ${data.outcome.failureReason}` : ""}`);
  }

  async function updateProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const response = await fetch(`/api/drivers/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
      name: form.get("name"), employeeNumber: form.get("employeeNumber") || undefined, identityReference: form.get("identityReference") || undefined, contactPhone: form.get("contactPhone") || undefined, contactEmail: form.get("contactEmail") || "", department: form.get("department") || undefined,
      licenceNumber: form.get("licenceNumber") || undefined, licenceClass: form.get("licenceClass") || undefined, licenceIssueDate: form.get("licenceIssueDate") || undefined, licenceExpiry: form.get("licenceExpiry") || undefined,
      pdpStatus: form.get("pdpStatus"), pdpNumber: form.get("pdpNumber") || undefined, pdpExpiry: form.get("pdpExpiry") || undefined, restrictions: form.get("restrictions") || undefined, notes: form.get("notes") || undefined,
    }) });
    const result = await response.json();
    if (!response.ok) setError(result.error ?? "Driver details could not be saved"); else await load();
  }

  async function requestFallback(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const res = await fetch(`/api/drivers/${id}/facial-verification/manual-fallback`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason: fallbackReason }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to request fallback");
      return;
    }
    setFallbackReason("");
    await load();
  }

  async function resolveFallback(fallbackId: string, decision: "APPROVED" | "DENIED") {
    setError(null);
    const res = await fetch(`/api/facial-verification/manual-fallback/${fallbackId}/resolve`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    });
    const data = await res.json();
    if (!res.ok) {
      setError(data.error ?? "Failed to resolve fallback");
      return;
    }
    await load();
  }

  const tabItems = useMemo(() => [
    { key: "overview" as const, label: "Overview" },
    { key: "assignment" as const, label: "Assignment" },
    { key: "documents" as const, label: "Documents" },
    { key: "movements" as const, label: "Movements" },
    { key: "biometric" as const, label: "Biometric" },
    { key: "history" as const, label: "History" },
  ], []);

  const requestedTab = searchParams.get("tab");
  const activeTab: TabKey = (TAB_KEYS as readonly string[]).includes(requestedTab ?? "") ? (requestedTab as TabKey) : "overview";

  function selectTab(key: string) {
    const next = new URLSearchParams(searchParams.toString());
    next.set("tab", key);
    router.replace(`?${next.toString()}`, { scroll: false });
  }

  if (loading) return <main className="p-8 text-[13px] text-ink-3">Loading…</main>;
  if (!driver) return <main className="p-8 text-[13px] text-crit-dark">{error ?? "Driver not found"}</main>;

  return (
    <main className="min-h-screen bg-canvas p-8">
      <div className="mx-auto max-w-5xl space-y-6">
        <Card>
          <div className="flex items-center justify-between">
            <div>
              <h1 className="text-[21px] font-semibold text-ink">{driver.name}</h1>
              <p className="text-[13px] text-ink-3">{driver.employeeNumber ?? "No employee number"}</p>
            </div>
            <StatusBadge status={DRIVER_STATUS_KEY[driver.status]} label={humanizeStatus(driver.status)} />
          </div>
          {error && <div role="alert" className="mt-3 rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        </Card>

        <Tabs items={tabItems} value={activeTab} onChange={selectTab} />

        <TabPanel active={activeTab === "overview"}>
          <div className="space-y-6">
            <Card>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-[13px]">
                <dt className="text-ink-3">Licence</dt>
                <dd className="font-mono text-ink">{driver.licenceNumber ?? "—"} {driver.licenceClass ?? ""}</dd>
                <dt className="text-ink-3">Licence expiry</dt>
                <dd className="text-ink">{driver.licenceExpiry ? new Date(driver.licenceExpiry).toLocaleDateString() : "—"} <ExpiryWarning iso={driver.licenceExpiry} what="Licence" now={now} /></dd>
                <dt className="text-ink-3">Licence issue</dt>
                <dd className="text-ink">{driver.licenceIssueDate ? new Date(driver.licenceIssueDate).toLocaleDateString() : "—"}</dd>
                <dt className="text-ink-3">PDP</dt>
                <dd className="font-mono text-ink">{driver.pdpNumber ?? "—"}</dd>
                <dt className="text-ink-3">Permit status</dt>
                <dd className="text-ink">{driver.pdpStatus.replaceAll("_", " ")}</dd>
                {driver.pdpStatus !== "NOT_REQUIRED" && (
                  <>
                    <dt className="text-ink-3">PrDP expiry</dt>
                    <dd className="text-ink">{driver.pdpExpiry ? new Date(driver.pdpExpiry).toLocaleDateString() : "—"} <ExpiryWarning iso={driver.pdpExpiry} what="PrDP" now={now} /></dd>
                  </>
                )}
                <dt className="text-ink-3">Contact</dt>
                <dd className="text-ink">{driver.contactPhone ?? driver.contactEmail ?? "—"}</dd>
                <dt className="text-ink-3">Department</dt>
                <dd className="text-ink">{driver.department ?? "—"}</dd>
                <dt className="text-ink-3">Restrictions</dt>
                <dd className="text-ink">{driver.restrictions ?? "None"}</dd>
              </dl>

              <div className="mt-4 flex gap-2">
                {driver.status !== "ACTIVE" && (
                  <Button variant="secondary" size="sm" onClick={() => setStatus("ACTIVE")}>Reactivate</Button>
                )}
                {driver.status !== "SUSPENDED" && (
                  <Button variant="secondary" size="sm" onClick={() => setStatus("SUSPENDED")}>Suspend</Button>
                )}
                {driver.status !== "BLACKLISTED" && (
                  <Button variant="destructive-secondary" size="sm" onClick={() => setStatus("BLACKLISTED")}>Blacklist</Button>
                )}
              </div>

              <details className="mt-5 rounded-panel bg-sunken p-lg">
                <summary className="cursor-pointer text-[13px] font-semibold text-ink">Edit private driver and licence details</summary>
                <form onSubmit={updateProfile} className="mt-4 grid gap-3 sm:grid-cols-2">
                  <label className="text-[11.5px] font-semibold text-ink-2">Name and surname<Input name="name" required defaultValue={driver.name} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Employee number<Input name="employeeNumber" defaultValue={driver.employeeNumber ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">ID / passport reference<Input name="identityReference" defaultValue={driver.identityReference ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Contact phone<Input name="contactPhone" defaultValue={driver.contactPhone ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Contact email<Input name="contactEmail" type="email" defaultValue={driver.contactEmail ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Department<Input name="department" defaultValue={driver.department ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Licence number<Input name="licenceNumber" defaultValue={driver.licenceNumber ?? ""} className="mt-1" mono /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Licence class<Input name="licenceClass" defaultValue={driver.licenceClass ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Licence issue date<Input name="licenceIssueDate" type="date" defaultValue={driver.licenceIssueDate?.slice(0, 10) ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Licence expiry<Input name="licenceExpiry" type="date" defaultValue={driver.licenceExpiry?.slice(0, 10) ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Permit status<Select name="pdpStatus" defaultValue={driver.pdpStatus} className="mt-1"><option>NOT_REQUIRED</option><option>VALID</option><option>PENDING</option><option>EXPIRED</option><option>SUSPENDED</option></Select></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Permit number<Input name="pdpNumber" defaultValue={driver.pdpNumber ?? ""} className="mt-1" mono /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2">Permit expiry<Input name="pdpExpiry" type="date" defaultValue={driver.pdpExpiry?.slice(0, 10) ?? ""} className="mt-1" /></label>
                  <label className="text-[11.5px] font-semibold text-ink-2 sm:col-span-2">Restrictions<textarea name="restrictions" defaultValue={driver.restrictions ?? ""} className="mt-1 w-full rounded-control border border-line-strong px-2.5 py-2 text-[13px] focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" /></label>
                  {driver.notes !== null && <label className="text-[11.5px] font-semibold text-ink-2 sm:col-span-2">Authorised internal notes<textarea name="notes" defaultValue={driver.notes ?? ""} className="mt-1 w-full rounded-control border border-line-strong px-2.5 py-2 text-[13px] focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20" /></label>}
                  <Button type="submit" className="sm:col-span-2">Save driver details</Button>
                </form>
              </details>
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
              <PrivateProfileUpload ownerType="DRIVER_PORTRAIT" ownerId={driver.id} currentMediaAssetId={driver.portraitMediaAssetId} linkEndpoint={`/api/drivers/${driver.id}`} linkField="portraitMediaAssetId" label={`Driver profile image for ${driver.name}`} onChanged={load} />
              {rating && (
                <Card>
                  <h2 className="text-[15px] font-semibold text-ink">Operational governance rating</h2>
                  <div className="mt-2 flex items-center gap-2">
                    <StatusBadge status={RATING_STATUS_KEY[rating.status]} label={`${rating.label} · ${rating.score}/100`} />
                  </div>
                  <p className="mt-2 text-[11.5px] text-ink-3">{rating.disclaimer}</p>
                  <ul className="mt-3 space-y-2 text-[13px]">
                    {rating.factors.map((factor) => (
                      <li key={factor.code} className="text-ink">
                        <strong className={factor.impact < 0 ? "text-crit-dark" : "text-ok-dark"}>{factor.impact < 0 ? `${factor.impact}: ` : "✓ "}</strong>{factor.label}
                        {factor.action && <span className="block text-[11.5px] text-ink-3">Action: {factor.action}</span>}
                      </li>
                    ))}
                  </ul>
                  <p className="mt-3 text-[11.5px] text-ink-3">Rule {rating.ruleVersion} · calculated {new Date(rating.calculatedAt).toLocaleString()}</p>
                </Card>
              )}
            </div>
          </div>
        </TabPanel>

        <TabPanel active={activeTab === "assignment"}>
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-semibold text-ink">Vehicle assignment history</h2>
              <Link href="/admin/assignments" className="text-[11.5px] font-semibold text-accent hover:underline">Manage assignments</Link>
            </div>
            <ul className="mt-3 space-y-2 text-[13px]">
              {assignments.map((assignment) => (
                <li key={assignment.id} className="rounded-control bg-sunken p-md">
                  <Link href={`/admin/vehicles/${assignment.vehicle.id}`} className="font-medium text-ink hover:underline">{assignment.vehicle.registrationNumber}</Link> · {assignment.vehicle.category.replaceAll("_", " ")} · <strong className="text-ink">{humanizeStatus(assignment.status)}</strong>
                  <span className="block text-[11.5px] text-ink-3">{new Date(assignment.effectiveFrom).toLocaleString()} — {assignment.effectiveTo ? new Date(assignment.effectiveTo).toLocaleString() : "current"} · {assignment.assignedBy.name} · {assignment.reason}</span>
                </li>
              ))}
              {assignments.length === 0 && <li className="text-ink-3">No assignment history.</li>}
            </ul>
          </Card>
        </TabPanel>

        <TabPanel active={activeTab === "documents"}>
          <ComplianceDocumentsPanel ownerType="DRIVER" ownerId={driver.id} documents={documents} onChanged={load} />
        </TabPanel>

        <TabPanel active={activeTab === "movements"}>
          <Card>
            <h2 className="text-[15px] font-semibold text-ink">Recent gate activity and exceptions</h2>
            <ul className="mt-3 space-y-2 text-[13px]">
              {gateActivity.map((event) => (
                <li key={event.id} className="border-b border-line-soft pb-2">
                  <Link href={`/gate/events/${event.id}`} className="font-medium text-ink hover:underline">{event.direction} · {event.vehicle.registrationNumber}</Link>
                  <span className="block text-[11.5px] text-ink-3">{event.gate.name} · {humanizeStatus(event.status)} · {new Date(event.createdAt).toLocaleString()}</span>
                  {event.exceptions.map((exception) => <span key={exception.id} className="block text-[11.5px] text-crit-dark">{humanizeStatus(exception.severity)}: {exception.description} · {exception.resolvedAt ? "resolved" : "open"}</span>)}
                </li>
              ))}
              {gateActivity.length === 0 && <li className="text-ink-3">No gate activity.</li>}
            </ul>
          </Card>
        </TabPanel>

        <TabPanel active={activeTab === "biometric"}>
          <div className="space-y-6">
            {enrolmentStatus && (
              <Card>
                <h2 className="mb-3 text-[15px] font-semibold text-ink">Biometric enrolment</h2>
                <p className="mb-3 text-[13px] text-ink-2">
                  Status: <span className={enrolmentStatus.enrolled ? "font-medium text-ok-dark" : "text-ink-3"}>{enrolmentStatus.enrolled ? "Enrolled" : "Not enrolled"}</span>
                  {enrolmentStatus.enrolledAt && ` · enrolled ${new Date(enrolmentStatus.enrolledAt).toLocaleString()}`}
                </p>

                {!showEnrolmentCapture && (
                  <Button onClick={() => setShowEnrolmentCapture(true)}>
                    {enrolmentStatus.enrolled ? "Re-enrol" : "Enrol driver"}
                  </Button>
                )}
                {showEnrolmentCapture && (
                  <DriverFacialEnrolmentCapture
                    driverId={driver.id}
                    onEnrolled={() => {
                      setShowEnrolmentCapture(false);
                      loadEnrolment();
                    }}
                  />
                )}

                {enrolmentStatus.enrolled && (
                  <div className="mt-4 flex gap-2">
                    <Input
                      value={revokeReason}
                      onChange={(e) => setRevokeReason(e.target.value)}
                      placeholder="Reason for revocation"
                      className="flex-1"
                    />
                    <Button variant="destructive-secondary" onClick={revokeEnrolment}>
                      Revoke
                    </Button>
                  </div>
                )}

                {enrolmentHistory.length > 0 && (
                  <ul className="mt-4 space-y-1 text-[11.5px] text-ink-2">
                    {enrolmentHistory.map((h) => (
                      <li key={h.id} className="border-b border-line-soft pb-1">
                        {humanizeStatus(h.status)} — enrolled {new Date(h.enrolledAt).toLocaleString()}
                        {h.revokedAt && ` · revoked ${new Date(h.revokedAt).toLocaleString()}${h.revokedReason ? ` (${h.revokedReason})` : ""}`}
                      </li>
                    ))}
                  </ul>
                )}

                {enrolmentHistory.some((entry) => entry.status !== "DELETED") && !deletionRequests.some((entry) => ["PENDING_APPROVAL", "APPROVED", "IN_RECOVERY"].includes(entry.status)) && (
                  <form onSubmit={requestTemplateDeletion} className="mt-5 space-y-2 border-t border-line-soft pt-4">
                    <label htmlFor="biometric-deletion-reason" className="block text-[13px] font-medium text-ink">Request biometric material deletion</label>
                    <p className="text-[11.5px] text-ink-2">A different authorized user must approve. Material is erased only after the 30-day recovery window; safe chronology remains.</p>
                    <div className="flex flex-wrap gap-2">
                      <Input id="biometric-deletion-reason" required minLength={10} value={deletionReason} onChange={(event) => setDeletionReason(event.target.value)} placeholder="Required deletion reason" className="min-h-11 flex-1" />
                      <Button type="submit" variant="destructive-secondary">Request deletion</Button>
                    </div>
                  </form>
                )}

                {deletionRequests.length > 0 && (
                  <div className="mt-4 space-y-2" aria-label="Biometric deletion requests">
                    {deletionRequests.map((request) => (
                      <div key={request.id} className="rounded-control border border-line p-md text-[11.5px] text-ink-2">
                        <p><span className="font-semibold text-ink">{humanizeStatus(request.status)}</span> — {request.reason}</p>
                        <p>Requested {new Date(request.initiatedAt).toLocaleString()}{request.recoveryExpiresAt ? ` · deletion eligible after ${new Date(request.recoveryExpiresAt).toLocaleString()}` : ""}</p>
                        {request.status === "PENDING_APPROVAL" && <Button type="button" variant="secondary" size="sm" className="mt-2" onClick={() => decideTemplateDeletion(request.id, "APPROVE")}>Approve as independent reviewer</Button>}
                        {request.status === "APPROVED" && <Button type="button" variant="destructive-secondary" size="sm" className="mt-2" onClick={() => decideTemplateDeletion(request.id, "COMPLETE")}>Complete after recovery window</Button>}
                        {request.completedAt && <p>Material deleted {new Date(request.completedAt).toLocaleString()}</p>}
                      </div>
                    ))}
                  </div>
                )}
              </Card>
            )}

            <Card>
              <h2 className="mb-3 text-[15px] font-semibold text-ink">Synthetic facial-verification scenarios</h2>
              <p className="mb-3 rounded-control border border-pending-line bg-pending-tint px-3 py-2 text-[13px] font-semibold text-pending-dark" role="note">
                SYNTHETIC BIOMETRIC TEST — NOT REAL FACIAL VERIFICATION
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => runMockVerification()}>
                  Verify (should pass)
                </Button>
                <Button variant="secondary" size="sm" onClick={() => runMockVerification("not_verified")}>
                  Force not verified
                </Button>
                <Button variant="secondary" size="sm" onClick={() => runMockVerification("liveness_failed")}>
                  Force liveness failed
                </Button>
                <Button variant="secondary" size="sm" onClick={() => runMockVerification("unavailable")}>
                  Force provider unavailable
                </Button>
              </div>
              {verifyResult && <p className="mt-3 text-[13px] text-ink-2">Result: {verifyResult}</p>}

              <form onSubmit={requestFallback} className="mt-4 flex gap-2">
                <Input
                  value={fallbackReason}
                  onChange={(e) => setFallbackReason(e.target.value)}
                  placeholder="Reason for manual fallback"
                  required
                  className="flex-1"
                />
                <Button type="submit">
                  Request manual fallback
                </Button>
              </form>

              {fallbacks.length > 0 && (
                <ul className="mt-4 space-y-2 text-[13px]">
                  {fallbacks.map((f) => (
                    <li key={f.id} className="rounded-control border border-line p-sm">
                      <div className="flex items-center justify-between">
                        <span className="text-ink">{f.reason}</span>
                        <StatusBadge status={f.status === "APPROVED" ? "approved" : f.status === "DENIED" ? "rejected" : "pending"} label={humanizeStatus(f.status)} />
                      </div>
                      {f.status === "PENDING" && (
                        <div className="mt-2 flex gap-2">
                          <Button variant="secondary" size="sm" onClick={() => resolveFallback(f.id, "APPROVED")}>
                            Approve
                          </Button>
                          <Button variant="destructive-secondary" size="sm" onClick={() => resolveFallback(f.id, "DENIED")}>
                            Deny
                          </Button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </TabPanel>

        <TabPanel active={activeTab === "history"}>
          <Card>
            <h2 className="text-[15px] font-semibold text-ink">Audit chronology</h2>
            <ul className="mt-3 space-y-2 text-[13px]">
              {auditHistory.map((entry) => (
                <li key={entry.id} className="border-b border-line-soft pb-2">
                  <strong className="text-ink">{entry.action}</strong>
                  <span className="block text-[11.5px] text-ink-3">{new Date(entry.timestamp).toLocaleString()} · {entry.user?.name ?? "System"}{entry.reason ? ` · ${entry.reason}` : ""}</span>
                </li>
              ))}
              {auditHistory.length === 0 && <li className="text-ink-3">No matching audit events.</li>}
            </ul>
          </Card>
        </TabPanel>
      </div>
    </main>
  );
}

/** Renewal warning beside a licence/PrDP expiry: expired, or within 30 days (the default reminder window). */
function ExpiryWarning({ iso, what, now }: { iso: string | null; what: string; now: number | null }) {
  if (!iso || now === null) return null;
  const days = Math.ceil((new Date(iso).getTime() - now) / 86_400_000);
  if (days > 30) return null;
  const expired = days < 0;
  return (
    <span className={`ml-1 rounded-badge border px-[7px] py-[3px] text-[11px] font-semibold ${expired ? "border-crit-line bg-crit-tint text-crit-dark" : "border-warn-line bg-warn-tint text-warn-dark"}`}>
      {expired ? `${what} expired — renewal required` : `${what} expires in ${days} day${days === 1 ? "" : "s"} — renew`}
    </span>
  );
}
