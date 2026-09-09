"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell, Select, Input, Button, Alert, StatusBadge } from "@/components/ui";

interface Destination {
  id: string;
  type: "SFTP" | "S3_COMPATIBLE";
  label: string;
  hostOrEndpoint: string;
  remotePath: string | null;
  status: "ACTIVE" | "DISABLED";
  hasCredentialReference: boolean;
}

interface Transfer {
  id: string;
  status: string;
  encrypted: boolean;
  manifestSha256: string;
  transferredAt: string | null;
  verifiedAt: string | null;
  restoreVerifiedAt: string | null;
  failureReason: string | null;
  destination: { label: string; type: string };
}

interface ExportRequestOption {
  id: string;
  status: string;
  requestedAt: string;
  assetCount: number | null;
}

function transferStatusBadge(status: string) {
  if (status === "VERIFIED") return <StatusBadge status="compliant" label="Verified" />;
  if (status === "TRANSFERRED") return <StatusBadge status="active" label="Transferred" />;
  if (status === "FAILED") return <StatusBadge status="critical" label="Failed" />;
  return <StatusBadge status="pending" label="Pending" />;
}

export default function BackupConfigurationPage() {
  const [destination, setDestination] = useState<Destination | null>(null);
  const [form, setForm] = useState({ type: "SFTP" as "SFTP" | "S3_COMPATIBLE", label: "", hostOrEndpoint: "", remotePath: "", credentialReference: "" });
  const [transfers, setTransfers] = useState<Transfer[]>([]);
  const [exportOptions, setExportOptions] = useState<ExportRequestOption[]>([]);
  const [selectedExportId, setSelectedExportId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [destRes, transfersRes, exportsRes] = await Promise.all([
        fetch("/api/admin/backup/destination"),
        fetch("/api/admin/backup/transfers"),
        fetch("/api/retention/export-requests"),
      ]);
      const destData = await destRes.json();
      const transfersData = await transfersRes.json();
      const exportsData = await exportsRes.json();
      if (!destRes.ok) throw new Error(destData.error ?? "Failed to load backup destination");
      if (destData.destination) {
        setDestination(destData.destination);
        setForm({
          type: destData.destination.type, label: destData.destination.label,
          hostOrEndpoint: destData.destination.hostOrEndpoint, remotePath: destData.destination.remotePath ?? "", credentialReference: "",
        });
      }
      if (transfersRes.ok) setTransfers(transfersData.transfers);
      if (exportsRes.ok) setExportOptions(exportsData.exportRequests.filter((e: ExportRequestOption) => e.status === "READY"));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  async function saveDestination() {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/backup/destination", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to save destination");
        return;
      }
      setDestination(data.destination);
      setMessage("Backup destination saved.");
    } finally {
      setBusy(false);
    }
  }

  async function startBackup() {
    if (!selectedExportId) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/admin/backup/transfers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ exportRequestId: selectedExportId }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to start backup transfer");
        return;
      }
      setMessage("Backup transfer queued — it will be attempted by the next scheduled run.");
      await load();
    } finally {
      setBusy(false);
    }
  }

  async function recordRestoreVerification(transferId: string) {
    const method = window.prompt("How was the restore verified? (e.g. \"Downloaded and opened sample files from the destination\")");
    if (!method) return;
    setBusy(true);
    try {
      const res = await fetch(`/api/admin/backup/transfers/${transferId}/restore-verification`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ method }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Failed to record restore verification");
        return;
      }
      await load();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Backup configuration</h1>
        <p className="mt-1 text-[13px] text-ink-2">
          Transfers a tenant-scoped export manifest to infrastructure you control — never a raw database dump.
          No SFTP/S3 vendor connection is active yet, so transfers are recorded and logged but not actually
          delivered to a live external destination until one is configured platform-side.
        </p>
      </div>

      {error && <Alert tone="crit" title={error} />}
      {message && <Alert tone="ok" title={message} />}

      <Card>
        <h2 className="mb-3 text-[13px] font-semibold text-ink">Destination</h2>
        <div className="space-y-3">
          <Select className="w-auto" value={form.type} onChange={(e) => setForm({ ...form, type: e.target.value as "SFTP" | "S3_COMPATIBLE" })}>
            <option value="SFTP">SFTP</option>
            <option value="S3_COMPATIBLE">S3-compatible</option>
          </Select>
          <Input placeholder="Label (e.g. Head office NAS)" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          <Input placeholder="Host or endpoint" value={form.hostOrEndpoint} onChange={(e) => setForm({ ...form, hostOrEndpoint: e.target.value })} />
          <Input placeholder="Remote path (optional)" value={form.remotePath} onChange={(e) => setForm({ ...form, remotePath: e.target.value })} />
          <Input placeholder="Credential reference (optional — never a raw secret)" value={form.credentialReference} onChange={(e) => setForm({ ...form, credentialReference: e.target.value })} />
          {destination?.hasCredentialReference && (
            <p className="text-[11.5px] text-ink-3">A credential reference is already configured — leave the field above blank to keep it unchanged, or enter a new value to replace it.</p>
          )}
          <Button disabled={busy || !form.label || !form.hostOrEndpoint} onClick={saveDestination}>
            {destination ? "Update destination" : "Save destination"}
          </Button>
          {destination && <StatusBadge status={destination.status === "ACTIVE" ? "active" : "inactive"} />}
        </div>
      </Card>

      <Card>
        <h2 className="mb-3 text-[13px] font-semibold text-ink">Back up now</h2>
        <div className="flex flex-wrap items-center gap-2">
          <Select className="w-auto" value={selectedExportId} onChange={(e) => setSelectedExportId(e.target.value)}>
            <option value="">Select a ready export…</option>
            {exportOptions.map((e) => (
              <option key={e.id} value={e.id}>
                {new Date(e.requestedAt).toLocaleDateString()} — {e.assetCount ?? 0} file(s)
              </option>
            ))}
          </Select>
          <Button disabled={busy || !selectedExportId || !destination} onClick={startBackup}>
            Queue backup transfer
          </Button>
        </div>
        {!destination && <p className="mt-2 text-[11.5px] text-warn-dark">Save a destination first.</p>}
        {exportOptions.length === 0 && <p className="mt-2 text-[11.5px] text-ink-3">No READY export requests yet — create one from Retention &amp; deletion first.</p>}
      </Card>

      <Card>
        <h2 className="mb-3 text-[13px] font-semibold text-ink">Transfer history</h2>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Destination</TableHeaderCell>
              <TableHeaderCell>Status</TableHeaderCell>
              <TableHeaderCell>Encrypted</TableHeaderCell>
              <TableHeaderCell>Integrity hash</TableHeaderCell>
              <TableHeaderCell>Restore verified</TableHeaderCell>
              <TableHeaderCell />
            </TableRow>
          </TableHead>
          <tbody>
            {transfers.map((t) => (
              <TableRow key={t.id}>
                <TableCell>{t.destination.label}</TableCell>
                <TableCell>{transferStatusBadge(t.status)}</TableCell>
                <TableCell>{t.encrypted ? "Yes" : "No"}</TableCell>
                <TableCell className="font-mono text-[11px] text-ink-3">{t.manifestSha256.slice(0, 16)}…</TableCell>
                <TableCell>{t.restoreVerifiedAt ? new Date(t.restoreVerifiedAt).toLocaleDateString() : "—"}</TableCell>
                <TableCell>
                  {(t.status === "TRANSFERRED" || t.status === "VERIFIED") && !t.restoreVerifiedAt && (
                    <Button size="sm" disabled={busy} onClick={() => recordRestoreVerification(t.id)}>
                      Record restore verification
                    </Button>
                  )}
                  {t.status === "FAILED" && t.failureReason && <span className="text-[11px] text-crit-dark">{t.failureReason}</span>}
                </TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
        {transfers.length === 0 && <p className="text-[13px] text-ink-2">No backup transfers yet.</p>}
      </Card>
    </div>
  );
}
