import Link from "next/link";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import type { PermissionAction, PermissionResource } from "@/lib/auth/permissions";
import { LogoutButton } from "@/components/logout-button";

type NavLink = { label: string; href: string; permission?: [PermissionResource, PermissionAction] };
type NavGroup = { label: string; items: NavLink[] };
type NavEntry = NavLink | NavGroup;

function isGroup(entry: NavEntry): entry is NavGroup {
  return "items" in entry;
}

/**
 * WS1 (customer UX): before this, the nav was a flat, unconditional list of
 * 7 links, regardless of role or permission — most of the product's built
 * surfaces (billing, reconciliation/exceptions, investigations, analytics,
 * notifications, tracker, governance rules, retention, import, security
 * dashboard, platform admin, ...) had no navigation entry point at all, so a
 * customer could only reach them if told the exact URL. This groups the
 * full surface into a plain-English, role-aware structure (each item only
 * renders when the signed-in user actually holds the permission the
 * underlying page/API requires — computed server-side via hasPermission(),
 * the same check every route enforces itself, so hiding a link here is a
 * usability improvement, never the access-control boundary: a user who
 * navigates to a hidden route directly is still denied by the route itself).
 */
const NAV_STRUCTURE: NavEntry[] = [
  { label: "Dashboard", href: "/dashboard" },
  {
    label: "Fleet",
    items: [
      { label: "Vehicles", href: "/admin/vehicles", permission: ["vehicle", "VIEW"] },
      { label: "Tyre layouts", href: "/admin/tyre-configs", permission: ["tyrePositionConfig", "VIEW"] },
      { label: "Vehicle-use policies", href: "/admin/vehicle-use-policies", permission: ["vehicleUsePolicy", "VIEW"] },
    ],
  },
  { label: "Drivers", href: "/admin/drivers", permission: ["driver", "VIEW"] },
  {
    label: "Dispatch",
    items: [
      { label: "Movements", href: "/admin/movements", permission: ["movement", "VIEW"] },
      { label: "Driver–vehicle assignments", href: "/admin/assignments", permission: ["driver", "VIEW"] },
    ],
  },
  {
    label: "Gate operations",
    items: [
      { label: "Find approved movement", href: "/gate", permission: ["gateEvent", "VIEW"] },
      { label: "Gate events", href: "/gate/events", permission: ["gateEvent", "VIEW"] },
    ],
  },
  {
    label: "Tracker",
    items: [
      { label: "Tracker provider", href: "/admin/tracker-configuration", permission: ["telematics", "VIEW"] },
      { label: "Geofences", href: "/admin/geofences", permission: ["telematics", "VIEW"] },
    ],
  },
  {
    label: "Documents",
    items: [
      { label: "All documents", href: "/admin/documents", permission: ["complianceDocument", "VIEW"] },
      { label: "Document expiry rules", href: "/admin/document-rules", permission: ["tenant", "CONFIGURE"] },
      { label: "Retention & deletion", href: "/admin/retention", permission: ["retention", "VIEW"] },
    ],
  },
  { label: "Exceptions", href: "/admin/reconciliations", permission: ["reconciliation", "VIEW"] },
  { label: "Investigations", href: "/investigations", permission: ["investigationCase", "VIEW"] },
  {
    label: "Reports",
    items: [
      { label: "Governance summary", href: "/admin/pilot-governance-summary", permission: ["governanceAnalytics", "VIEW"] },
      { label: "Executive analytics", href: "/analytics", permission: ["governanceAnalytics", "VIEW"] },
      { label: "Indicators", href: "/analytics/indicators", permission: ["analyticsIndicator", "VIEW"] },
      { label: "Analytics rules", href: "/analytics/rules", permission: ["analyticsRule", "VIEW"] },
      { label: "Security dashboard", href: "/admin/security-dashboard", permission: ["gateEvent", "VIEW"] },
    ],
  },
  { label: "Notifications", href: "/notifications" },
  {
    label: "Settings",
    items: [
      { label: "Company setup", href: "/onboarding", permission: ["tenant", "CONFIGURE"] },
      { label: "Operating rules", href: "/admin/governance-settings", permission: ["analyticsRule", "VIEW"] },
      { label: "Sites & gates", href: "/admin/organisation", permission: ["site", "VIEW"] },
      { label: "Staff", href: "/admin/users", permission: ["user", "VIEW"] },
      { label: "Billing", href: "/admin/billing", permission: ["tenantBilling", "VIEW"] },
      { label: "Import fleet & staff data", href: "/admin/import", permission: ["vehicle", "CREATE"] },
      { label: "Storage & retention", href: "/admin/storage-dashboard", permission: ["retention", "VIEW"] },
    ],
  },
  {
    label: "Platform admin",
    items: [
      { label: "Customer tenants", href: "/platform/tenants", permission: ["platformTenant", "VIEW"] },
      { label: "Platform billing", href: "/platform/billing", permission: ["platformTenant", "VIEW"] },
      { label: "Pilot readiness", href: "/platform/readiness", permission: ["platformTenant", "VIEW"] },
      { label: "Support access", href: "/platform/support-access", permission: ["supportAccessSession", "VIEW"] },
      { label: "Storage dashboard", href: "/platform/storage-dashboard", permission: ["platformTenant", "VIEW"] },
    ],
  },
];

export async function AppNavigation() {
  const session = await getSession();
  if (!session) return null;

  const allLinks = NAV_STRUCTURE.flatMap((entry) => (isGroup(entry) ? entry.items : [entry]));
  const permissionChecks = await Promise.all(
    allLinks.map((link) => (link.permission ? hasPermission(session, link.permission[0], link.permission[1]) : Promise.resolve(true))),
  );
  const allowedByHref = new Map(allLinks.map((link, i) => [link.href, permissionChecks[i]]));

  const visibleGroups = NAV_STRUCTURE.map((entry) => {
    if (!isGroup(entry)) {
      return allowedByHref.get(entry.href) ? entry : null;
    }
    const items = entry.items.filter((item) => allowedByHref.get(item.href));
    return items.length > 0 ? { ...entry, items } : null;
  }).filter((entry): entry is NavEntry => entry !== null);

  return (
    <nav aria-label="Primary navigation" className="min-w-0 border-b border-slate-800 bg-slate-950 text-white">
      <div className="mx-auto flex min-w-0 max-w-7xl items-center gap-2 px-3 py-3 sm:gap-4 sm:px-6 lg:px-8">
        <Link href="/dashboard" prefetch={false} className="inline-flex min-h-6 shrink-0 items-center text-sm font-bold tracking-tight">
          Genbridge <span className="text-cyan-300">Fleet</span>
        </Link>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto" aria-label="Application sections">
          {visibleGroups.map((entry) =>
            isGroup(entry) ? (
              <details key={entry.label} className="group relative shrink-0">
                {/* Chromium's accessibility tree does not reliably map a
                    <summary> to role="button" on its own (it can expose as
                    plain "generic"), so screen readers and other
                    accessibility-tree-based tooling may not announce it as
                    interactive — an explicit role fixes that without
                    changing <details>'s native open/close behaviour. */}
                <summary role="button" className="flex cursor-pointer list-none items-center gap-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300 [&::-webkit-details-marker]:hidden">
                  {entry.label}
                  <span aria-hidden="true" className="text-[10px] transition-transform group-open:rotate-180">▾</span>
                </summary>
                <div className="absolute left-0 z-20 mt-1 min-w-48 rounded-lg border border-slate-800 bg-slate-900 py-1 shadow-xl">
                  {entry.items.map((item) => (
                    <Link key={item.href} href={item.href} prefetch={false} className="block whitespace-nowrap px-3 py-2 text-xs font-medium text-slate-200 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300">
                      {item.label}
                    </Link>
                  ))}
                </div>
              </details>
            ) : (
              <Link key={entry.href} href={entry.href} prefetch={false} className="whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-medium text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-2 focus-visible:outline-cyan-300">
                {entry.label}
              </Link>
            ),
          )}
        </div>
        <span className="hidden shrink-0 text-xs text-slate-400 xl:block">{session.roleName}</span>
        <LogoutButton />
      </div>
    </nav>
  );
}
