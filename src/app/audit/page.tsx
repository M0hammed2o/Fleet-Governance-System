import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { prisma } from "@/lib/db/prisma";
import { listAuditTrail } from "@/lib/repositories/audit-trail-repository";
import { parseAuditFilters } from "@/lib/audit/audit-filters";
import { Card, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";

const FIELD = "h-[36px] rounded-control border border-line-strong bg-panel px-3 text-[13px] text-ink focus:border-accent focus:outline-none";

function summarise(value: unknown): string {
  if (value == null) return "";
  const text = JSON.stringify(value);
  return text.length > 140 ? `${text.slice(0, 140)}…` : text;
}

function entityHref(entityType: string, entityId: string): string | null {
  switch (entityType) {
    case "Vehicle": return `/admin/vehicles/${entityId}`;
    case "Driver": return `/admin/drivers/${entityId}`;
    case "MovementAuthorisation": return `/admin/movements/${entityId}`;
    case "GateEvent": return `/gate/events/${entityId}`;
    case "Reconciliation": return `/admin/reconciliations/${entityId}`;
    case "InvestigationCase": return `/investigations/${entityId}`;
    default: return null;
  }
}

/** Audit Trail: the tenant's append-only audit log, searchable, newest first. */
export default async function AuditTrailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword) redirect("/change-password");
  if (!(await hasPermission(session, "auditLog", "VIEW"))) redirect("/dashboard");

  const raw = await searchParams;
  const get = (key: string) => {
    const value = raw[key];
    return Array.isArray(value) ? value[0] : value;
  };
  const filters = parseAuditFilters(get);
  const [{ items, total, page, pageSize, entityTypes }, canExport, tenant] = await Promise.all([
    listAuditTrail(session.tenantId, filters),
    hasPermission(session, "auditLog", "EXPORT"),
    prisma.tenant.findUnique({ where: { id: session.tenantId }, select: { timezone: true } }),
  ]);
  const fmt = new Intl.DateTimeFormat("en-ZA", { timeZone: tenant?.timezone || "Africa/Johannesburg", dateStyle: "medium", timeStyle: "medium" });
  const pages = Math.max(1, Math.ceil(total / pageSize));
  const query = new URLSearchParams(Object.entries({ q: get("q"), entityType: get("entityType"), from: get("from"), to: get("to") }).filter((e): e is [string, string] => Boolean(e[1])));
  const pageHref = (n: number) => `/audit?${new URLSearchParams([...query.entries(), ["page", String(n)]]).toString()}`;

  return (
    <main className="mx-auto w-full max-w-[1520px] px-6 pb-10 max-sm:px-3">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-bold tracking-tight text-ink">Audit Trail</h1>
          <p className="text-[13px] text-ink-2">Every recorded change, decision and evidence access in this organisation. Entries cannot be edited or deleted.</p>
        </div>
        {canExport && (
          <a href={`/api/audit/export?${query.toString()}`} className="inline-flex h-[36px] items-center rounded-control bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover">
            Export CSV
          </a>
        )}
      </div>

      <Card className="mb-4">
        <form className="flex flex-wrap items-end gap-3" action="/audit">
          <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">Search
            <input name="q" defaultValue={get("q") ?? ""} placeholder="Trip number, action, user…" className={`${FIELD} mt-1 w-[240px]`} />
          </label>
          <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">Record type
            <select name="entityType" defaultValue={get("entityType") ?? ""} className={`${FIELD} mt-1`}>
              <option value="">All</option>
              {entityTypes.map((t) => <option key={t} value={t}>{t}</option>)}
            </select>
          </label>
          <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">From
            <input type="date" name="from" defaultValue={get("from") ?? ""} className={`${FIELD} mt-1`} />
          </label>
          <label className="flex flex-col text-[11.5px] font-semibold text-ink-2">To
            <input type="date" name="to" defaultValue={get("to") ?? ""} className={`${FIELD} mt-1`} />
          </label>
          <button type="submit" className="h-[36px] rounded-control bg-brand px-4 text-[13px] font-semibold text-white">Filter</button>
          <Link href="/audit" className="h-[36px] content-center text-[13px] font-semibold text-accent hover:underline">Clear</Link>
        </form>
      </Card>

      <Card>
        <p className="mb-3 text-[12px] text-ink-3">{total.toLocaleString("en-ZA")} entr{total === 1 ? "y" : "ies"} · page {page} of {pages}</p>
        <Table minWidth={900}>
          <TableHead>
            <tr>
              <TableHeaderCell>When</TableHeaderCell>
              <TableHeaderCell>Who</TableHeaderCell>
              <TableHeaderCell>Action</TableHeaderCell>
              <TableHeaderCell>Record</TableHeaderCell>
              <TableHeaderCell>Detail</TableHeaderCell>
            </tr>
          </TableHead>
          <tbody>
            {items.map((entry) => {
              const href = entityHref(entry.entityType, entry.entityId);
              return (
                <TableRow key={entry.id}>
                  <TableCell><span className="whitespace-nowrap font-mono text-[12px]">{fmt.format(entry.timestamp)}</span></TableCell>
                  <TableCell>{entry.user?.name ?? <span className="text-ink-3">System</span>}</TableCell>
                  <TableCell><span className="font-mono text-[12px]">{entry.action}</span></TableCell>
                  <TableCell>
                    <span className="text-[12px] text-ink-3">{entry.entityType}</span>{" "}
                    {href ? <Link href={href} className="font-mono text-[12px] text-accent hover:underline">{entry.entityId.slice(0, 12)}</Link> : <span className="font-mono text-[12px]">{entry.entityId.slice(0, 12)}</span>}
                  </TableCell>
                  <TableCell>
                    <span className="block max-w-[420px] truncate text-[12px] text-ink-2" title={[entry.reason, summarise(entry.afterValue)].filter(Boolean).join(" · ")}>
                      {[entry.reason, summarise(entry.afterValue)].filter(Boolean).join(" · ") || "—"}
                    </span>
                  </TableCell>
                </TableRow>
              );
            })}
            {items.length === 0 && (
              <TableRow><td colSpan={5} className="px-3 py-3 text-[13px] text-ink-3">No audit entries match these filters.</td></TableRow>
            )}
          </tbody>
        </Table>
        {pages > 1 && (
          <nav aria-label="Pagination" className="mt-4 flex items-center gap-3 text-[13px]">
            {page > 1 ? <Link href={pageHref(page - 1)} className="font-semibold text-accent hover:underline">← Newer</Link> : <span className="text-ink-3">← Newer</span>}
            {page < pages ? <Link href={pageHref(page + 1)} className="font-semibold text-accent hover:underline">Older →</Link> : <span className="text-ink-3">Older →</span>}
          </nav>
        )}
      </Card>
    </main>
  );
}
