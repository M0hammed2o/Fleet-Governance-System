import type {
  MobileBootstrapResponse,
  PermissionKey,
} from "@genbridge/shared-types";

export type MobileArea =
  | "guard"
  | "owner"
  | "myday"
  | "notifications"
  | "profile";

export function hasPermission(
  permissions: PermissionKey[],
  key: PermissionKey,
): boolean {
  return permissions.includes(key);
}

export function allowedAreas(bootstrap: MobileBootstrapResponse): MobileArea[] {
  const areas: MobileArea[] = [];
  if (bootstrap.capabilities.guard) areas.push("guard");
  if (bootstrap.capabilities.ownerOverview) areas.push("owner");
  if (bootstrap.capabilities.driverSelfService) areas.push("myday");
  areas.push("notifications", "profile");
  return areas;
}

export function authorizeDeepLink(
  path: string,
  bootstrap: MobileBootstrapResponse,
): boolean {
  const normalized = path.split("?")[0].replace(/^\//, "");
  if (!normalized || normalized === "login" || normalized === "home")
    return true;
  if (normalized === "guard" || normalized.startsWith("guard/"))
    return bootstrap.capabilities.guard;
  if (normalized.startsWith("owner/investigations/"))
    return bootstrap.capabilities.investigations;
  if (normalized === "owner" || normalized.startsWith("owner/"))
    return bootstrap.capabilities.ownerOverview;
  // A driver's own day. Nothing under it, because there is nothing to drill into:
  // the whole surface is one read-only screen about this driver.
  if (normalized === "myday") return bootstrap.capabilities.driverSelfService;
  return normalized === "notifications" || normalized === "profile";
}
