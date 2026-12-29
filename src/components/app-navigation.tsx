import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import type { PermissionAction, PermissionResource } from "@/lib/auth/permissions";
import { prisma } from "@/lib/db/prisma";
import { AppHeader, type HeaderGroup, type HeaderLink } from "@/components/app-header";

type NavLink = { label: string; href: string; icon?: string; permission?: [PermissionResource, PermissionAction] };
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
/**
 * The approved v0.3 header shows the core operational modules as top-level
 * pills; everything else stays reachable, grouped as before, under "More".
 */
const PRIMARY_NAV: NavLink[] = [
  { label: "Dashboard", href: "/dashboard", icon: "dashboard" },
  { label: "Vehicles", href: "/admin/vehicles", icon: "truck", permission: ["vehicle", "VIEW"] },
  { label: "Fleet Map", href: "/admin/fleet-map", icon: "pin", permission: ["telematics", "VIEW"] },
  { label: "Dispatch", href: "/dispatch", icon: "dispatch", permission: ["movement", "VIEW"] },
  { label: "Cargo", href: "/cargo", icon: "cargo", permission: ["gateEvent", "VIEW"] },
  { label: "Gate Security", href: "/gate", icon: "gate", permission: ["gateEvent", "VIEW"] },
  { label: "Inspections", href: "/gate/events", icon: "inspect", permission: ["gateEvent", "VIEW"] },
  { label: "Audit Trail", href: "/audit", icon: "audit", permission: ["auditLog", "VIEW"] },
];

const NAV_STRUCTURE: NavEntry[] = [
  {
    label: "Fleet",
    items: [
      { label: "Vehicle register", href: "/admin/vehicles/register", permission: ["vehicle", "VIEW"] },
      { label: "Operations summary", href: "/dashboard/operations" },
      { label: "Inspection schedules", href: "/admin/inspection-templates", permission: ["inspectionTemplate", "VIEW"] },
      { label: "Tyre layouts", href: "/admin/tyre-configs", permission: ["tyrePositionConfig", "VIEW"] },
      { label: "Vehicle-use policies", href: "/admin/vehicle-use-policies", permission: ["vehicleUsePolicy", "VIEW"] },
    ],
  },
  { label: "Drivers", href: "/admin/drivers", permission: ["driver", "VIEW"] },
  {
    label: "Dispatch",
    items: [
      { label: "Driver–vehicle assignments", href: "/admin/assignments", permission: ["driver", "VIEW"] },
    ],
  },
  {
    label: "Gate operations",
    items: [
      { label: "Security dashboard", href: "/admin/security-dashboard", permission: ["gateEvent", "VIEW"] },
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
      { label: "Backup configuration", href: "/admin/backup-configuration", permission: ["retention", "VIEW"] },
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
    ],
  },
  { label: "Notifications", href: "/notifications" },
  {
    label: "Settings",
    items: [
      { label: "Company setup", href: "/onboarding", permission: ["tenant", "CONFIGURE"] },
      { label: "Operating rules", href: "/admin/governance-settings", permission: ["analyticsRule", "VIEW"] },
      { label: "WhatsApp notifications", href: "/admin/whatsapp-preferences", permission: ["tenant", "CONFIGURE"] },
      { label: "Sites & gates", href: "/admin/organisation", permission: ["site", "VIEW"] },
      { label: "Staff", href: "/admin/users", permission: ["user", "VIEW"] },
      { label: "Billing", href: "/admin/billing", permission: ["tenantBilling", "VIEW"] },
      { label: "Usage", href: "/admin/usage", permission: ["tenantBilling", "VIEW"] },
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
      { label: "Backup visibility", href: "/platform/backup-visibility", permission: ["platformTenant", "VIEW"] },
      { label: "Usage visibility", href: "/platform/usage-visibility", permission: ["platformTenant", "VIEW"] },
    ],
  },
];

export async function AppNavigation() {
  const session = await getSession();
  if (!session) return null;

  const allLinks = [...PRIMARY_NAV, ...NAV_STRUCTURE.flatMap((entry) => (isGroup(entry) ? entry.items : [entry]))];
  const permissionChecks = await Promise.all(
    allLinks.map((link) => (link.permission ? hasPermission(session, link.permission[0], link.permission[1]) : Promise.resolve(true))),
  );
  const allowedByHref = new Map(allLinks.map((link, i) => [link.href, permissionChecks[i]]));
  const strip = ({ label, href, icon }: NavLink): HeaderLink => ({ label, href, icon });

  const primary = PRIMARY_NAV.filter((link) => allowedByHref.get(link.href)).map(strip);
  // Ungrouped entries ("Drivers", "Exceptions", ...) become single-item groups in the More menu.
  const more: HeaderGroup[] = NAV_STRUCTURE.map((entry) => {
    const items = (isGroup(entry) ? entry.items : [entry]).filter((item) => allowedByHref.get(item.href)).map(strip);
    return { label: entry.label, items };
  }).filter((group) => group.items.length > 0);

  const [user, tenant] = await Promise.all([
    prisma.user.findFirst({ where: { id: session.userId, tenantId: session.tenantId }, select: { name: true } }),
    prisma.tenant.findUnique({ where: { id: session.tenantId }, select: { name: true } }),
  ]);
  const name = user?.name ?? "User";
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]!.toUpperCase()).join("");

  return <AppHeader primary={primary} more={more} user={{ name, role: session.roleName, initials }} tenantName={tenant?.name ?? ""} mustChangePassword={session.mustChangePassword === true} />;
}
