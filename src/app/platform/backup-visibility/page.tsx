"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell, StatusBadge, LoadingState, ErrorState } from "@/components/ui";

interface Row {
  tenantId: string;
  tenantName: string;
  destinationConfigured: boolean;
  destinationStatus: "ACTIVE" | "DISABLED" | null;
  totalTransfers: number;
  verifiedTransfers: number;
  failedTransfers: number;
  lastTransferAt: string | null;
}

export default function PlatformBackupVisibilityPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/platform/backup-visibility");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load backup visibility");
      setRows(data.rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  if (error) return <ErrorState detail={error} onRetry={load} />;
  if (!rows) return <LoadingState label="Loading backup visibility…" />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Backup visibility</h1>
        <p className="mt-1 text-[13px] text-ink-2">Every tenant&apos;s backup destination configuration and transfer health.</p>
      </div>
      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Tenant</TableHeaderCell>
              <TableHeaderCell>Destination</TableHeaderCell>
              <TableHeaderCell>Transfers</TableHeaderCell>
              <TableHeaderCell>Verified</TableHeaderCell>
              <TableHeaderCell>Failed</TableHeaderCell>
              <TableHeaderCell>Last transfer</TableHeaderCell>
            </TableRow>
          </TableHead>
          <tbody>
            {rows.map((row) => (
              <TableRow key={row.tenantId}>
                <TableCell>{row.tenantName}</TableCell>
                <TableCell>
                  {row.destinationConfigured ? (
                    <StatusBadge status={row.destinationStatus === "ACTIVE" ? "active" : "inactive"} label={row.destinationStatus === "ACTIVE" ? "Configured" : "Disabled"} />
                  ) : (
                    <StatusBadge status="inactive" label="Not configured" />
                  )}
                </TableCell>
                <TableCell>{row.totalTransfers}</TableCell>
                <TableCell>{row.verifiedTransfers}</TableCell>
                <TableCell>{row.failedTransfers > 0 ? <span className="font-semibold text-crit-dark">{row.failedTransfers}</span> : 0}</TableCell>
                <TableCell className="text-[12px] text-ink-2">{row.lastTransferAt ? new Date(row.lastTransferAt).toLocaleString() : "—"}</TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
