import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { getManagementDashboard } from "@/lib/repositories/management-dashboard-repository";
import { PrivateImage } from "@/components/private-image";
import { humanizeStatus } from "@/lib/format/status-labels";
import { Card, StatusBadge, SignalTile, Table, TableHead, TableHeaderCell, TableRow, TableCell } from "@/components/ui";
import type { StatusKey } from "@/components/ui";

const RATING_STATUS_KEY: Record<"GOOD_STANDING" | "REVIEW_REQUIRED" | "SERIOUS_ATTENTION", StatusKey> = {
  GOOD_STANDING: "ratingGood",
  REVIEW_REQUIRED: "ratingReview",
  SERIOUS_ATTENTION: "ratingSerious",
};

const HEADER_LINK = "inline-flex h-[34px] items-center rounded-control border border-line-dark px-3.5 text-[13px] font-semibold text-ink-inv-2 hover:bg-chrome-700";
const HEADER_PRIMARY = "inline-flex h-[34px] items-center rounded-control bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover";
const CARD_LINK = "text-[13px] font-semibold text-accent hover:underline";

type AttentionItem = { label: string; detail: string; href: string; severity: "critical" | "warning" };

export default async function DashboardPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  // R-24: an account still holding a temporary credential may only change its password.
  if (session.mustChangePassword) redirect("/change-password");
  const [canViewDrivers, canViewVehicles, canViewPlatform, canViewExternalPortal] = await Promise.all([
    hasPermission(session, "driver", "VIEW"), hasPermission(session, "vehicle", "VIEW"),
    hasPermission(session, "platformTenant", "CONFIGURE"), hasPermission(session, "externalAuditorPortal", "VIEW"),
  ]);
  if (!canViewDrivers || !canViewVehicles) {
    return (
      <main className="min-h-screen bg-canvas px-4 py-10">
        <Card className="mx-auto max-w-2xl p-xl">
          <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-3">Role-based access</p>
          <h1 className="mt-2 text-[30px] font-semibold tracking-tight text-ink">Workspace access</h1>
          <p className="mt-3 text-[13px] text-ink-2">Signed in as {session.roleName}. Use the authorised portal for this role.</p>
          <div className="mt-6 grid gap-3 sm:grid-cols-2">
            {canViewPlatform && <Link href="/platform/readiness" className={HEADER_PRIMARY.replace("text-white", "text-white").concat(" w-full justify-center bg-accent")}>Platform readiness</Link>}
            {canViewPlatform && <Link href="/platform/tenants" className="inline-flex h-[34px] w-full items-center justify-center rounded-control border border-line px-3.5 text-[13px] font-semibold text-ink hover:bg-raised">Customer tenants</Link>}
            {canViewExternalPortal && <Link href="/external-auditor" className="inline-flex h-[34px] w-full items-center justify-center rounded-control bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover">External auditor portal</Link>}
          </div>
        </Card>
      </main>
    );
  }
  const dashboard = await getManagementDashboard(session.tenantId);
  if (!dashboard) redirect("/login");
  const canViewAnalytics = await hasPermission(session, "governanceAnalytics", "VIEW");
  const m = dashboard.metrics;
  const trackerUnavailable = dashboard.trackerConfiguration.connectionState !== "CONNECTED";

  // Highest-severity, most actionable problems first — never 30 equally
  // weighted cards. Each item only appears when it's actually true, and
  // links straight to the filtered list it represents.
  const attention: AttentionItem[] = [
    m.unresolvedInvestigations > 0 && { label: "Unresolved investigations", detail: `${m.unresolvedInvestigations} open`, href: "/investigations", severity: "critical" as const },
    m.trackerMismatchCount > 0 && { label: "Tracker vs gate mismatches", detail: `${m.trackerMismatchCount} open discrepanc${m.trackerMismatchCount === 1 ? "y" : "ies"}`, href: "/admin/reconciliations", severity: "critical" as const },
    m.overdueMovements > 0 && { label: "Overdue vehicles", detail: `${m.overdueMovements} past expected return`, href: "/dispatch?filter=OVERDUE", severity: "critical" as const },
    trackerUnavailable && { label: "Tracker unavailable", detail: dashboard.trackerConfiguration.connectionState.replaceAll("_", " ").toLowerCase(), href: "/admin/tracker-configuration", severity: "warning" as const },
    m.dispatchesAwaitingApproval > 0 && { label: "Approvals waiting", detail: `${m.dispatchesAwaitingApproval} submitted dispatch${m.dispatchesAwaitingApproval === 1 ? "" : "es"}`, href: "/dispatch?filter=SUBMITTED", severity: "warning" as const },
    m.expiringDocuments > 0 && { label: "Document expiries", detail: `${m.expiringDocuments} due or expired within ${m.documentExpiryWarningDays} days`, href: "/admin/documents", severity: "warning" as const },
    m.documentsNeedingReview > 0 && { label: "Documents need review", detail: `${m.documentsNeedingReview} awaiting confirmation`, href: "/admin/documents", severity: "warning" as const },
    m.openExceptions > 0 && { label: "Open exceptions", detail: `${m.openExceptions} in the operational review queue`, href: "/admin/reconciliations", severity: "warning" as const },
  ].filter((item): item is AttentionItem => Boolean(item));

  // Out / on site / available / overdue and the compliance percentage all come from one place
  // (lib/fleet/fleet-status-summary.ts), and each tile carries the definition its number was
  // built from — the owner should never have to guess what "available" counted.
  const f = dashboard.fleetStatus;
  const fleetToday: [string, string | number, string][] = [
    ["Fleet loaded", `${m.totalVehicles} / ${m.declaredVehicles}`, `${m.outstandingVehicles} outstanding`],
    ["Out", f.out, "On a movement in progress — left the site, not yet checked back in"],
    ["On site", f.onSite, "Every other vehicle on the fleet list, workshop vehicles included"],
    ["Available", f.available, "On site and operational — could be dispatched now"],
    [
      "Overdue",
      f.overdue,
      `Out and past the expected return, allowing ${f.lateReturnToleranceMinutes} min grace`,
    ],
    [
      "Document compliance",
      f.compliance.percentage === null ? "—" : `${f.compliance.percentage}%`,
      `${f.compliance.vehiclesWithExpiredDocuments} with an expired document · ${f.compliance.vehiclesWithoutDocuments} with none loaded, which this does not count against you`,
    ],
    ["Unavailable", m.unavailableVehicles, "Workshop, security lockout or decommissioned"],
    ["Drivers", m.totalDrivers, `${m.assignedDrivers} assigned · ${m.unassignedDrivers} unassigned`],
  ];

  return (
    <main className="min-h-screen bg-canvas px-4 py-6 sm:px-6 lg:px-8">
      <div className="mx-auto max-w-7xl space-y-6">
        <header className="overflow-hidden rounded-panel bg-chrome-900 p-lg text-white sm:p-xl">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="text-[10.5px] font-semibold uppercase tracking-wider text-ink-inv-3">Management overview</p>
              <h1 className="mt-2 text-[30px] font-semibold tracking-tight text-white">{dashboard.tenant.name}</h1>
              <p className="mt-2 max-w-2xl text-[13px] text-ink-inv-2">Explainable fleet governance, assignments, expiry exposure and recent gate activity.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href="/notifications" prefetch={false} className={HEADER_LINK}>Notifications</Link>
              <Link href="/admin/pilot-governance-summary" prefetch={false} className={HEADER_LINK}>Governance summary</Link>
              <Link href="/onboarding" prefetch={false} className={HEADER_LINK}>Onboarding</Link>
              <Link href="/admin/drivers" prefetch={false} className={HEADER_PRIMARY}>Add driver</Link>
              <Link href="/admin/vehicles" prefetch={false} className={HEADER_PRIMARY}>Add vehicle</Link>
            </div>
          </div>
          {dashboard.tenant.demoWorkspace && (
            <div className="mt-6 rounded-control border border-warn-strong/30 bg-warn-strong/10 p-md text-[13px] text-warn-line">
              <strong>Controlled synthetic demonstration.</strong> Tracking data is not live. <span className="font-bold">SYNTHETIC BIOMETRIC TEST — NOT REAL FACIAL VERIFICATION</span>
            </div>
          )}
        </header>

        <section aria-label="Needs attention">
          <Card className="p-lg sm:p-xl">
            <h2 className="text-[21px] font-semibold text-ink">Needs attention</h2>
            {attention.length === 0 ? (
              <p className="mt-3 rounded-control bg-ok-tint p-md text-[13px] text-ok-dark">Nothing needs your attention right now.</p>
            ) : (
              <ul className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                {attention.map((item) => (
                  <li key={item.label}>
                    <Link
                      href={item.href}
                      prefetch={false}
                      className={`block h-full rounded-panel border-l-[3px] p-md transition hover:shadow-e1 ${
                        item.severity === "critical" ? "border-l-crit-strong bg-crit-tint" : "border-l-warn-strong bg-warn-tint"
                      }`}
                    >
                      <p className={`text-[13px] font-semibold ${item.severity === "critical" ? "text-crit-dark" : "text-warn-dark"}`}>{item.label}</p>
                      <p className={`mt-1 text-[12.2px] ${item.severity === "critical" ? "text-crit-dark" : "text-warn-dark"}`}>{item.detail}</p>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </section>

        <section aria-label="Fleet today" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
          {fleetToday.map(([label, value, detail]) => (
            <SignalTile key={label} label={label} value={value} detail={detail} />
          ))}
        </section>

        <section aria-label="Current movements" className="grid gap-6 lg:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="text-[21px] font-semibold text-ink">Current movements</h2>
              <Link href="/dispatch" prefetch={false} className={CARD_LINK}>View all →</Link>
            </div>
            <p className="mt-2 text-[13px] text-ink-2">{m.departuresToday} out / {m.returnsToday} in today · {m.dispatchesAwaitingApproval} awaiting approval · {m.overdueMovements} overdue</p>
          </Card>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Assignment overview</h2>
            <p className="mt-2 text-[13px] text-ink-2">{m.assignedDrivers} active assignment{m.assignedDrivers === 1 ? "" : "s"}; {m.unassignedDrivers} driver{m.unassignedDrivers === 1 ? "" : "s"} currently unassigned.</p>
            <Link href="/admin/assignments" prefetch={false} className="mt-4 inline-flex h-[34px] items-center rounded-control bg-accent px-3.5 text-[13px] font-semibold text-white hover:bg-accent-hover">Manage assignments</Link>
          </Card>
        </section>

        <section aria-label="Compliance" className="grid gap-6 lg:grid-cols-2">
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="text-[21px] font-semibold text-ink">Compliance</h2>
              <Link href="/admin/documents" prefetch={false} className={CARD_LINK}>Open Documents →</Link>
            </div>
            <p className="mt-2 text-[13px] text-ink-2">{m.expiringDocuments} document{m.expiringDocuments === 1 ? "" : "s"} due or expired within {m.documentExpiryWarningDays} days · {m.documentsNeedingReview} awaiting review</p>
          </Card>
          <Card>
            <div className="flex items-center justify-between">
              <h2 className="text-[21px] font-semibold text-ink">Tracker status</h2>
              <Link href="/admin/tracker-configuration" prefetch={false} className={CARD_LINK}>Configure →</Link>
            </div>
            <p className="mt-2 text-[13px] text-ink-2">{dashboard.trackerConfiguration.providerLabel} · {dashboard.trackerConfiguration.connectionState.replaceAll("_", " ")}</p>
            <p className="mt-1 text-[11.5px] text-ink-3">{dashboard.trackerConfiguration.mappedVehicleCount} mapped · {dashboard.trackerConfiguration.unmappedVehicleCount} unmapped of {dashboard.trackerConfiguration.trackedVehicleCount} vehicles</p>
          </Card>
        </section>

        <section aria-label="Driver governance ratings">
          <Card className="p-lg sm:p-xl">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <h2 className="text-[21px] font-semibold text-ink">Driver governance ratings</h2>
                <p className="mt-1 text-[13px] text-ink-3">Deterministic operational indicators. They are not findings of misconduct.</p>
              </div>
              {canViewAnalytics && <Link href="/analytics" prefetch={false} className={CARD_LINK}>Governance analytics →</Link>}
            </div>
            <div className="mt-5 grid gap-4 lg:hidden">
              {dashboard.ratings.map(({ driver, currentVehicle, rating }) => (
                <article key={driver.id} className="min-w-0 overflow-hidden rounded-panel border border-line p-md">
                  <div className="flex min-w-0 items-center gap-3">
                    <div className="size-12 shrink-0 overflow-hidden rounded-full">
                      <PrivateImage mediaAssetId={driver.portraitMediaAssetId} alt={`Profile image for ${driver.name}`} fallback={driver.name.split(" ").map((part) => part[0]).slice(0, 2).join("")} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <Link href={`/admin/drivers/${driver.id}`} prefetch={false} className="font-semibold text-ink hover:underline">{driver.name}</Link>
                      <p className="truncate text-[13px] text-ink-3">{currentVehicle ? `${currentVehicle.registrationNumber} · ${currentVehicle.category.replaceAll("_", " ")}` : "No vehicle assigned"}</p>
                    </div>
                    <StatusBadge status={RATING_STATUS_KEY[rating.status]} label={`${rating.label} · ${rating.score}`} className="shrink-0" />
                  </div>
                  <p className="mt-3 break-words text-[11.5px] text-ink-3">{rating.factors.filter((factor) => factor.kind === "attention").slice(0, 2).map((factor) => factor.label).join(" · ") || "No current attention factors"}</p>
                </article>
              ))}
            </div>
            <div className="mt-5 hidden lg:block">
              <Table minWidth={900}>
                <TableHead>
                  <tr>
                    <TableHeaderCell>Driver</TableHeaderCell>
                    <TableHeaderCell>Current vehicle</TableHeaderCell>
                    <TableHeaderCell>Category</TableHeaderCell>
                    <TableHeaderCell>Rating</TableHeaderCell>
                    <TableHeaderCell>Contributing reasons</TableHeaderCell>
                    <TableHeaderCell>Calculated</TableHeaderCell>
                  </tr>
                </TableHead>
                <tbody>
                  {dashboard.ratings.map(({ driver, currentVehicle, rating }) => (
                    <TableRow key={driver.id} className="align-top">
                      <TableCell>
                        <div className="flex items-center gap-3">
                          <div className="size-10 overflow-hidden rounded-full">
                            <PrivateImage mediaAssetId={driver.portraitMediaAssetId} alt={`Profile image for ${driver.name}`} fallback={driver.name.split(" ").map((part) => part[0]).slice(0, 2).join("")} />
                          </div>
                          <Link href={`/admin/drivers/${driver.id}`} prefetch={false} className="font-semibold text-ink hover:underline">{driver.name}</Link>
                        </div>
                      </TableCell>
                      <TableCell>
                        {currentVehicle ? (
                          <Link href={`/admin/vehicles/${currentVehicle.id}`} prefetch={false} className="hover:underline">
                            <span className="font-mono">{currentVehicle.registrationNumber}</span>
                            <span className="block text-[11.5px] text-ink-3">{currentVehicle.fleetNumber ?? "No fleet number"}</span>
                          </Link>
                        ) : (
                          <span className="text-ink-3">Unassigned</span>
                        )}
                      </TableCell>
                      <TableCell>{currentVehicle?.category.replaceAll("_", " ") ?? "—"}</TableCell>
                      <TableCell><StatusBadge status={RATING_STATUS_KEY[rating.status]} label={`${rating.label} · ${rating.score}`} /></TableCell>
                      <TableCell className="max-w-sm text-[12.2px] leading-5 text-ink-2">{rating.factors.filter((factor) => factor.kind === "attention").slice(0, 3).map((factor) => factor.label).join(" · ") || "No current attention factors"}</TableCell>
                      <TableCell className="text-[11.5px] text-ink-3">{rating.calculatedAt.toLocaleString()}</TableCell>
                    </TableRow>
                  ))}
                </tbody>
              </Table>
            </div>
          </Card>
        </section>

        <section aria-label="Recent activity" className="grid gap-6 lg:grid-cols-3">
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">High-risk vehicles &amp; drivers</h2>
            <p className="mt-1 text-[11.5px] text-ink-3">Explainable indicators, not findings of misconduct.</p>
            <ul className="mt-3 space-y-1 text-[13px] text-ink-2">
              {dashboard.highRiskVehicles.slice(0, 3).map((v) => <li key={v.id} className="truncate">🚚 {v.label}</li>)}
              {dashboard.highRiskDrivers.slice(0, 3).map((d) => <li key={d.id} className="truncate">👤 {d.label}</li>)}
              {dashboard.highRiskVehicles.length === 0 && dashboard.highRiskDrivers.length === 0 && <li className="text-ink-3">None currently flagged.</li>}
            </ul>
          </Card>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Recent severe events</h2>
            <ul className="mt-3 space-y-2 text-[13px] text-ink-2">
              {dashboard.recentSevereEvents.map((event) => (
                <li key={event.id} className="flex flex-wrap items-center gap-1.5 border-b border-line-soft pb-2">
                  <StatusBadge status={event.severity === "CRITICAL" ? "critical" : "warning"} label={event.severity} />
                  {event.vehicleRegistration ?? "Unknown vehicle"} — {event.description}
                </li>
              ))}
              {dashboard.recentSevereEvents.length === 0 && <li className="text-ink-3">No unresolved high/critical exceptions.</li>}
            </ul>
          </Card>
          <Card>
            <h2 className="text-[21px] font-semibold text-ink">Recent gate activity</h2>
            <ul className="mt-3 space-y-3">
              {dashboard.recentGateEvents.map((event) => (
                <li key={event.id} className="flex items-start justify-between gap-3 border-b border-line-soft pb-3 text-[13px]">
                  <div>
                    <Link href={`/gate/events/${event.id}`} prefetch={false} className="font-medium text-ink hover:underline">{event.driver.name} · <span className="font-mono">{event.vehicle.registrationNumber}</span></Link>
                    <p className="text-[11.5px] text-ink-3">{event.gate.name} · {humanizeStatus(event.direction)} · {humanizeStatus(event.status)}</p>
                  </div>
                  <time className="shrink-0 text-[11.5px] text-ink-3">{event.createdAt.toLocaleDateString()}</time>
                </li>
              ))}
              {dashboard.recentGateEvents.length === 0 && <li className="text-[13px] text-ink-3">No gate activity recorded yet.</li>}
            </ul>
          </Card>
        </section>
      </div>
    </main>
  );
}
