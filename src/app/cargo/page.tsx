import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { prisma } from "@/lib/db/prisma";
import { humanizeStatus } from "@/lib/format/status-labels";
import { CARGO_VIEWS, getCargoRegister, type CargoRow, type CargoView, type SealCheck } from "@/lib/repositories/cargo-register-repository";
import { EvidenceLink } from "@/components/evidence-link";
import { Card, StatusBadge, Table, TableHead, TableHeaderCell, TableRow, TableCell, type StatusKey } from "@/components/ui";

const VIEW_LABEL: Record<CargoView, string> = { all: "All cargo", in_transit: "In transit", awaiting: "Awaiting departure", delivered: "Completed", problem: "Seal or load problem" };
const CHECK: Record<SealCheck, { status: StatusKey; label: string } | null> = {
  MATCHED: { status: "compliant", label: "Verified" },
  MISMATCH: { status: "critical", label: "Problem" },
  UNVERIFIED: { status: "warning", label: "Not verified" },
  PENDING: { status: "pending", label: "Not checked yet" },
  NO_SEAL: null,
};

function Check({ leg, canViewEvidence }: { leg: CargoRow["departure"]; canViewEvidence: boolean }) {
  const badge = CHECK[leg.check];
  if (!badge) return <span className="text-[12px] text-ink-3">No seal recorded</span>;
  return (
    <span className="flex flex-col items-start gap-1">
      {leg.gateEventId ? <Link href={`/gate/events/${leg.gateEventId}`} prefetch={false}><StatusBadge status={badge.status} label={badge.label} /></Link> : <StatusBadge status={badge.status} label={badge.label} />}
      {canViewEvidence && leg.evidenceId && <EvidenceLink mediaAssetId={leg.evidenceId} label="View photo" />}
    </span>
  );
}

/** Cargo: what each trip carries, its seal, and the gate's load checks. Access follows the trip and gate records it reads. */
export default async function CargoPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword) redirect("/change-password");
  const [canView, canViewGate, canCreate, canViewEvidence] = await Promise.all([
    hasPermission(session, "movement", "VIEW"), hasPermission(session, "gateEvent", "VIEW"), hasPermission(session, "movement", "CREATE"), hasPermission(session, "mediaAsset", "VIEW"),
  ]);
  if (!canView || !canViewGate) redirect("/dashboard");

  const raw = await searchParams;
  const get = (key: string) => (Array.isArray(raw[key]) ? raw[key][0] : raw[key]) as string | undefined;
  const view = CARGO_VIEWS.find((v) => v === get("view")) ?? "all";
  const search = get("q")?.slice(0, 100) ?? "";
  const requested = Number.parseInt(get("page") ?? "1", 10);
  const page = Number.isInteger(requested) && requested > 0 ? Math.min(requested, 10_000) : 1;
  const [register, tenant] = await Promise.all([
    getCargoRegister(session.tenantId, { view, search, page }),
    prisma.tenant.findUnique({ where: { id: session.tenantId }, select: { timezone: true } }),
  ]);
  const fmt = new Intl.DateTimeFormat("en-ZA", { timeZone: tenant?.timezone || "Africa/Johannesburg", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit", hour12: false });
  const href = (next: { view?: CargoView; page?: number }) => `/cargo?${new URLSearchParams({ view: next.view ?? view, ...(search ? { q: search } : {}), ...(next.page ? { page: String(next.page) } : {}) }).toString()}`;

  return (
    <main className="mx-auto w-full max-w-[1520px] px-6 pb-10 max-sm:px-3">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-[30px] font-bold tracking-tight text-ink">Cargo</h1>
          <p className="text-[13px] text-ink-2">Approved cargo, seals and the load checks recorded at the gate for every trip.</p>
        </div>
        {canCreate && <Link href="/dispatch" className="inline-flex h-[36px] items-center rounded-control bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover">New trip with cargo</Link>}
      </div>

      <nav aria-label="Cargo status" className="mb-4 flex flex-wrap gap-2">
        {CARGO_VIEWS.map((v) => (
          <Link key={v} href={href({ view: v })} prefetch={false} aria-current={v === view ? "page" : undefined}
            className={`inline-flex h-[40px] items-center gap-2 rounded-full border px-4 text-[13px] font-semibold ${v === view ? "border-brand bg-brand text-white" : "border-line bg-panel text-ink-2 hover:border-line-strong"}`}>
            {VIEW_LABEL[v]} <span className={v === view ? "text-white/80" : "text-ink-3"}>{register.counts[v].toLocaleString("en-ZA")}</span>
          </Link>
        ))}
      </nav>

      <Card>
        <form action="/cargo" className="mb-4 flex flex-wrap items-center gap-2">
          <input type="hidden" name="view" value={view} />
          <input name="q" aria-label="Search cargo" defaultValue={search} placeholder="Cargo, seal, delivery note, vehicle or trip…" className="h-[40px] min-w-0 flex-1 rounded-control border border-line-strong bg-panel px-3 text-[13px] text-ink focus:border-accent focus:outline-none sm:max-w-[380px]" />
          <button type="submit" className="h-[40px] rounded-control bg-brand px-4 text-[13px] font-semibold text-white">Search</button>
          <span className="text-[12px] text-ink-3">{register.total.toLocaleString("en-ZA")} trip{register.total === 1 ? "" : "s"}</span>
        </form>
        <Table minWidth={1080}>
          <TableHead>
            <tr>
              <TableHeaderCell>Trip</TableHeaderCell><TableHeaderCell>Cargo</TableHeaderCell><TableHeaderCell>Seal</TableHeaderCell><TableHeaderCell>Vehicle</TableHeaderCell>
              <TableHeaderCell>Destination</TableHeaderCell><TableHeaderCell>Departure check</TableHeaderCell><TableHeaderCell>Return check</TableHeaderCell>
            </tr>
          </TableHead>
          <tbody>
            {register.rows.map((row) => (
              <TableRow key={row.id} className="align-top">
                <TableCell>
                  <Link href={`/admin/movements/${row.id}`} prefetch={false} className="whitespace-nowrap font-mono text-[12px] font-semibold text-accent hover:underline">{row.reference}</Link>
                  <span className="block text-[12px] text-ink-3">{humanizeStatus(row.status)}{row.departedAt ? `, out ${fmt.format(row.departedAt)}` : ""}{row.returnedAt ? `, back ${fmt.format(row.returnedAt)}` : ""}</span>
                </TableCell>
                <TableCell className="max-w-[320px]"><span className="text-ink">{row.cargo}</span><span className="block text-[12px] text-ink-3">{[row.deliveryNote, row.purchaseOrder].filter(Boolean).join(" · ")}</span></TableCell>
                <TableCell><span className="whitespace-nowrap font-mono text-[12px]">{row.seal ?? "—"}</span></TableCell>
                <TableCell><span className="whitespace-nowrap font-semibold text-ink">{row.vehicle}</span><span className="block whitespace-nowrap text-[12px] text-ink-3">{row.registration} · {row.driver}</span></TableCell>
                <TableCell className="max-w-[220px] text-ink-2">{row.destination ?? "—"}</TableCell>
                <TableCell><Check leg={row.departure} canViewEvidence={canViewEvidence} /></TableCell>
                <TableCell><Check leg={row.arrival} canViewEvidence={canViewEvidence} /></TableCell>
              </TableRow>
            ))}
            {register.rows.length === 0 && <TableRow><td colSpan={7} className="px-3 py-4 text-[13px] text-ink-3">No cargo trips match. Add approved cargo when creating a trip in Dispatch.</td></TableRow>}
          </tbody>
        </Table>
        {register.pages > 1 && (
          <nav aria-label="Pagination" className="mt-4 flex items-center gap-3 text-[13px]">
            {page > 1 && <Link href={href({ page: page - 1 })} className="font-semibold text-accent hover:underline">← Newer</Link>}
            <span className="text-ink-3">Page {page} of {register.pages}</span>
            {page < register.pages && <Link href={href({ page: page + 1 })} className="font-semibold text-accent hover:underline">Older →</Link>}
          </nav>
        )}
      </Card>
    </main>
  );
}
