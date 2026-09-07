"use client";

import { useEffect, useState, useCallback } from "react";
import Link from "next/link";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Button, Card, Input, Select, SignalTile, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

interface DashboardCounts {
  byStatus: Record<string, number>;
  byPriority: Record<string, number>;
  overdueTaskCount: number;
  awaitingApprovalCount: number;
  activeHoldCount: number;
  recentlyUpdated: CaseSummary[];
}

interface CaseSummary {
  id: string;
  caseNumber: string;
  title: string;
  status: string;
  priority: string;
  outcome: string;
  confidentiality: string;
  source: string;
  updatedAt: string;
}

const SOURCE_OPTIONS = [
  { value: "MANUAL_CONCERN", label: "Manual concern" },
  { value: "SUSPECTED_UNAUTHORISED_USE", label: "Suspected unauthorised use" },
  { value: "MISSING_EVIDENCE", label: "Missing evidence" },
  { value: "GATE_EXCEPTION", label: "Gate exception (other)" },
  { value: "OTHER", label: "Other" },
] as const;

const REFERRAL_SOURCE_OPTIONS = [
  { value: "EXCEPTION", label: "Gate / GPS exception" },
  { value: "FACIAL_VERIFICATION_ATTEMPT", label: "Facial verification attempt" },
  { value: "GATE_EVENT_INSPECTION_ITEM", label: "Vehicle inspection item" },
  { value: "RECONCILIATION_DISCREPANCY", label: "Reconciliation discrepancy" },
] as const;

async function postJson(url: string, body?: unknown, method: string = "POST") {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `Request to ${url} failed`);
  return data;
}

export default function InvestigationsDashboardPage() {
  const [counts, setCounts] = useState<DashboardCounts | null>(null);
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [statusFilter, setStatusFilter] = useState("");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [showCreate, setShowCreate] = useState(false);
  const [showRefer, setShowRefer] = useState(false);
  const [createForm, setCreateForm] = useState({ title: "", description: "", source: "MANUAL_CONCERN", caseOwnerUserId: "" });
  const [referForm, setReferForm] = useState({ sourceType: "EXCEPTION", sourceRecordId: "", title: "", caseOwnerUserId: "" });

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (statusFilter) params.set("status", statusFilter);
      if (search) params.set("search", search);
      const [countsRes, casesRes] = await Promise.all([fetch("/api/investigations/dashboard"), fetch(`/api/investigations?${params.toString()}`)]);
      const countsData = await countsRes.json();
      const casesData = await casesRes.json();
      if (!countsRes.ok) throw new Error(countsData.error ?? "Failed to load dashboard");
      if (!casesRes.ok) throw new Error(casesData.error ?? "Failed to load cases");
      setCounts(countsData);
      setCases(casesData.cases);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, search]);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function submitCreate() {
    setError(null);
    setNotice(null);
    try {
      await postJson("/api/investigations", {
        title: createForm.title,
        description: createForm.description,
        source: createForm.source,
        caseOwnerUserId: createForm.caseOwnerUserId || undefined,
      });
      setNotice("Case created.");
      setShowCreate(false);
      setCreateForm({ title: "", description: "", source: "MANUAL_CONCERN", caseOwnerUserId: "" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create case");
    }
  }

  async function submitReferral() {
    setError(null);
    setNotice(null);
    try {
      const result = await postJson("/api/investigations/referrals", referForm);
      setNotice(result.wasExistingCase ? "An open case already existed for this record — reused it." : "Case created from referral.");
      setShowRefer(false);
      setReferForm({ sourceType: "EXCEPTION", sourceRecordId: "", title: "", caseOwnerUserId: "" });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to create referral");
    }
  }

  return (
    <main className="min-h-screen bg-canvas p-4 sm:p-8">
      <div className="mx-auto max-w-6xl space-y-6">
        <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h1 className="text-[30px] font-semibold text-ink">Investigations</h1>
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => setShowRefer((v) => !v)}>
              Refer a record
            </Button>
            <Button onClick={() => setShowCreate((v) => !v)}>
              New case
            </Button>
          </div>
        </div>

        {error && <div role="alert" className="rounded-panel border-l-[3px] border-l-crit-strong bg-crit-tint p-md"><p className="text-[13px] font-semibold text-crit-dark">{error}</p></div>}
        {notice && <p role="status" className="rounded-control border border-ok-line bg-ok-tint p-md text-[13px] text-ok-dark">{notice}</p>}

        {showCreate && (
          <Card className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Create a case manually</h2>
            <Input
              aria-label="Case title"
              placeholder="Title"
              value={createForm.title}
              onChange={(e) => setCreateForm((f) => ({ ...f, title: e.target.value }))}
            />
            <textarea
              aria-label="Case description"
              className="w-full rounded-control border border-line-strong px-2.5 py-2 text-[13px] focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/20"
              placeholder="Description / allegation as reported"
              value={createForm.description}
              onChange={(e) => setCreateForm((f) => ({ ...f, description: e.target.value }))}
            />
            <Select
              aria-label="Case source"
              className="w-auto"
              value={createForm.source}
              onChange={(e) => setCreateForm((f) => ({ ...f, source: e.target.value }))}
            >
              {SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Case owner user id"
              placeholder="Case owner user id (optional — defaults to you)"
              value={createForm.caseOwnerUserId}
              onChange={(e) => setCreateForm((f) => ({ ...f, caseOwnerUserId: e.target.value }))}
            />
            <Button
              disabled={!createForm.title || !createForm.description}
              onClick={submitCreate}
            >
              Create
            </Button>
          </Card>
        )}

        {showRefer && (
          <Card className="space-y-3">
            <h2 className="text-[15px] font-semibold text-ink">Refer an operational record to investigation</h2>
            <p className="text-[11.5px] text-ink-3">Opening a case never alters the original record — it stays under its own operational workflow.</p>
            <Select
              aria-label="Referral source type"
              className="w-auto"
              value={referForm.sourceType}
              onChange={(e) => setReferForm((f) => ({ ...f, sourceType: e.target.value }))}
            >
              {REFERRAL_SOURCE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </Select>
            <Input
              aria-label="Referral source record id"
              placeholder="Source record id"
              value={referForm.sourceRecordId}
              onChange={(e) => setReferForm((f) => ({ ...f, sourceRecordId: e.target.value }))}
            />
            <Input
              aria-label="Referral case title"
              placeholder="Case title"
              value={referForm.title}
              onChange={(e) => setReferForm((f) => ({ ...f, title: e.target.value }))}
            />
            <Input
              aria-label="Referral case owner user id"
              placeholder="Case owner user id"
              value={referForm.caseOwnerUserId}
              onChange={(e) => setReferForm((f) => ({ ...f, caseOwnerUserId: e.target.value }))}
            />
            <Button
              disabled={!referForm.sourceRecordId || !referForm.title || !referForm.caseOwnerUserId}
              onClick={submitReferral}
            >
              Refer
            </Button>
          </Card>
        )}

        {counts && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <SignalTile label="Open cases" value={Object.entries(counts.byStatus).filter(([s]) => s !== "CLOSED").reduce((sum, [, n]) => sum + n, 0)} />
            <SignalTile label="Awaiting approval" value={counts.awaitingApprovalCount} />
            <SignalTile label="Overdue tasks" value={counts.overdueTaskCount} tone={counts.overdueTaskCount > 0 ? "warn" : "neutral"} />
            <SignalTile label="Active evidence holds" value={counts.activeHoldCount} />
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <Select aria-label="Investigation status filter" className="w-auto max-w-full" value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
            <option value="">All statuses</option>
            {["DRAFT", "OPEN", "TRIAGE", "UNDER_INVESTIGATION", "AWAITING_INFORMATION", "AWAITING_APPROVAL", "CLOSED", "REOPENED"].map((s) => (
              <option key={s} value={s}>
                {s.replaceAll("_", " ")}
              </option>
            ))}
          </Select>
          <Input
            className="min-w-0 flex-1"
            placeholder="Search title or case number"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>

        <Card>
          {loading && <p className="text-[13px] text-ink-3">Loading…</p>}
          {!loading && cases.length === 0 && <p className="text-[13px] text-ink-3">No cases match this filter.</p>}
          {!loading && cases.length > 0 && (
            <Table minWidth={640}>
              <TableHead>
                <tr>
                  <TableHeaderCell>Case</TableHeaderCell>
                  <TableHeaderCell>Title</TableHeaderCell>
                  <TableHeaderCell>Status</TableHeaderCell>
                  <TableHeaderCell>Priority</TableHeaderCell>
                  <TableHeaderCell>Confidentiality</TableHeaderCell>
                  <TableHeaderCell>Updated</TableHeaderCell>
                </tr>
              </TableHead>
              <tbody>
                {cases.map((c) => (
                  <TableRow key={c.id}>
                    <TableCell>
                      <Link href={`/investigations/${c.id}`} className="font-mono text-accent hover:underline">
                        {c.caseNumber}
                      </Link>
                    </TableCell>
                    <TableCell className="text-ink">{c.title}</TableCell>
                    <TableCell className="text-ink-2">{c.status.replaceAll("_", " ")}</TableCell>
                    <TableCell className="text-ink-2">{humanizeStatus(c.priority)}</TableCell>
                    <TableCell>{c.confidentiality !== "STANDARD" && <span className="rounded-badge bg-warn-tint px-[7px] py-[3px] text-[11px] font-semibold text-warn-dark">{humanizeStatus(c.confidentiality)}</span>}</TableCell>
                    <TableCell className="text-[11.5px] text-ink-3">{new Date(c.updatedAt).toLocaleString()}</TableCell>
                  </TableRow>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </main>
  );
}
