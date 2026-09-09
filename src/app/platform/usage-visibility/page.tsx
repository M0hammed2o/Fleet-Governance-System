"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell, StatusBadge, LoadingState, ErrorState } from "@/components/ui";

type WarningLevel = "OK" | "WARNING_70" | "WARNING_85" | "WARNING_95" | "OVERAGE";

interface Row {
  tenantId: string;
  tenantName: string;
  activeVehicleCount: number;
  billableUserCount: number;
  storageLevel: WarningLevel;
  ocrLevel: WarningLevel;
  whatsappLevel: WarningLevel;
}

function levelBadge(level: WarningLevel) {
  if (level === "OVERAGE") return <StatusBadge status="critical" label="Over" />;
  if (level === "WARNING_95" || level === "WARNING_85") return <StatusBadge status="warning" label="High" />;
  if (level === "WARNING_70") return <StatusBadge status="warning" label="70%+" />;
  return <StatusBadge status="compliant" label="OK" />;
}

export default function PlatformUsageVisibilityPage() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/platform/usage-visibility");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load usage visibility");
      setRows(data.rows);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  if (error) return <ErrorState detail={error} onRetry={load} />;
  if (!rows) return <LoadingState label="Loading usage visibility…" />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Usage visibility</h1>
        <p className="mt-1 text-[13px] text-ink-2">Every tenant&apos;s current-period fair-use posture.</p>
      </div>
      <Card>
        <Table>
          <TableHead>
            <TableRow>
              <TableHeaderCell>Tenant</TableHeaderCell>
              <TableHeaderCell>Vehicles</TableHeaderCell>
              <TableHeaderCell>Users</TableHeaderCell>
              <TableHeaderCell>Storage</TableHeaderCell>
              <TableHeaderCell>OCR</TableHeaderCell>
              <TableHeaderCell>WhatsApp</TableHeaderCell>
            </TableRow>
          </TableHead>
          <tbody>
            {rows.map((row) => (
              <TableRow key={row.tenantId}>
                <TableCell>{row.tenantName}</TableCell>
                <TableCell>{row.activeVehicleCount}</TableCell>
                <TableCell>{row.billableUserCount}</TableCell>
                <TableCell>{levelBadge(row.storageLevel)}</TableCell>
                <TableCell>{levelBadge(row.ocrLevel)}</TableCell>
                <TableCell>{levelBadge(row.whatsappLevel)}</TableCell>
              </TableRow>
            ))}
          </tbody>
        </Table>
      </Card>
    </div>
  );
}
