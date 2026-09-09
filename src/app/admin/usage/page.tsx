"use client";

import { useEffect, useState, useCallback } from "react";
import { Card, StatusBadge, LoadingState, ErrorState } from "@/components/ui";

type WarningLevel = "OK" | "WARNING_70" | "WARNING_85" | "WARNING_95" | "OVERAGE";

interface MeteredAllowanceUsage {
  used: number;
  allowance: number;
  unit: "bytes" | "pages" | "messages";
  level: WarningLevel;
}

interface UsageSummary {
  periodStart: string;
  periodEnd: string;
  activeVehicleCount: number;
  billableUserCount: number;
  storage: MeteredAllowanceUsage;
  transfer: { available: false; reason: string };
  ocrPages: MeteredAllowanceUsage;
  whatsappMessages: MeteredAllowanceUsage;
  managedArchiveBytes: number;
}

function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(Math.abs(bytes)) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** exponent).toFixed(1)} ${units[exponent]}`;
}

function warningBadge(level: WarningLevel) {
  if (level === "OVERAGE") return <StatusBadge status="critical" label="Over allowance" />;
  if (level === "WARNING_95") return <StatusBadge status="critical" label="95%+" />;
  if (level === "WARNING_85") return <StatusBadge status="warning" label="85%+" />;
  if (level === "WARNING_70") return <StatusBadge status="warning" label="70%+" />;
  return <StatusBadge status="compliant" label="Within allowance" />;
}

function AllowanceCard({ title, usage, formatValue }: { title: string; usage: MeteredAllowanceUsage; formatValue: (n: number) => string }) {
  const percent = usage.allowance > 0 ? Math.min(100, Math.round((usage.used / usage.allowance) * 100)) : usage.used > 0 ? 100 : 0;
  const barColor = usage.level === "OVERAGE" || usage.level === "WARNING_95" ? "bg-crit-strong" : usage.level === "WARNING_85" || usage.level === "WARNING_70" ? "bg-warn-strong" : "bg-ok-strong";
  return (
    <Card>
      <div className="flex items-center justify-between">
        <h3 className="text-[13px] font-semibold text-ink">{title}</h3>
        {warningBadge(usage.level)}
      </div>
      <p className="mt-2 text-[13px] text-ink-2">
        {formatValue(usage.used)} of {formatValue(usage.allowance)} included
      </p>
      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-sunken">
        <div className={`h-full ${barColor}`} style={{ width: `${percent}%` }} />
      </div>
      {usage.level === "OVERAGE" && (
        <p className="mt-2 text-[11.5px] text-crit-dark">
          Over the included allowance — no functionality is blocked, but consider a larger add-on tier.
        </p>
      )}
    </Card>
  );
}

export default function UsagePage() {
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const res = await fetch("/api/admin/usage");
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? "Failed to load usage");
      setUsage(data.usage);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load");
    }
  }, []);

  useEffect(() => {
    queueMicrotask(load);
  }, [load]);

  if (error) return <ErrorState detail={error} onRetry={load} />;
  if (!usage) return <LoadingState label="Loading usage…" />;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-[15px] font-semibold text-ink">Usage</h1>
        <p className="mt-1 text-[13px] text-ink-2">
          {new Date(usage.periodStart).toLocaleDateString()} – {new Date(usage.periodEnd).toLocaleDateString()}. Going over an
          allowance never blocks gate operations or other safety-critical workflows — it only affects your bill.
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <h3 className="text-[13px] font-semibold text-ink">Active vehicles</h3>
          <p className="mt-2 text-[20px] font-semibold text-ink">{usage.activeVehicleCount}</p>
          <p className="text-[12px] text-ink-2">Billed per active vehicle — no free tier.</p>
        </Card>
        <Card>
          <h3 className="text-[13px] font-semibold text-ink">Billable users</h3>
          <p className="mt-2 text-[20px] font-semibold text-ink">{usage.billableUserCount}</p>
          <p className="text-[12px] text-ink-2">Active user accounts this period.</p>
        </Card>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <AllowanceCard title="Storage" usage={usage.storage} formatValue={formatBytes} />
        <AllowanceCard title="OCR pages" usage={usage.ocrPages} formatValue={(n) => `${n} page${n === 1 ? "" : "s"}`} />
        <AllowanceCard title="WhatsApp messages" usage={usage.whatsappMessages} formatValue={(n) => `${n} message${n === 1 ? "" : "s"}`} />
        <Card>
          <h3 className="text-[13px] font-semibold text-ink">Monthly transfer</h3>
          <p className="mt-2 text-[13px] text-ink-2">{usage.transfer.reason}</p>
        </Card>
      </div>

      <Card>
        <h3 className="text-[13px] font-semibold text-ink">Managed archive</h3>
        <p className="mt-2 text-[13px] text-ink-2">{formatBytes(usage.managedArchiveBytes)} in archive storage.</p>
      </Card>
    </div>
  );
}
