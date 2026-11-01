import { NextResponse } from "next/server";
import { requireApiPermission, apiErrorResponse } from "@/lib/auth/api-guard";
import { hasPermission } from "@/lib/auth/authorize";
import { prisma } from "@/lib/db/prisma";
import { getFleetOverview } from "@/lib/repositories/fleet-overview-repository";

/**
 * Everything the v0.3 Dashboard and Vehicles screens render, for the
 * session's own tenant only. Driver details are included only for callers
 * holding driver:VIEW; the action flags mirror the permissions each linked
 * route enforces itself (they hide buttons, they are not the access check).
 */
export async function GET() {
  try {
    const session = await requireApiPermission("vehicle", "VIEW");
    const [overview, canViewDrivers, canCreateMovement, canCreateVehicle, canViewGate, canExport, canViewAudit, canViewMedia, user] = await Promise.all([
      getFleetOverview(session.tenantId),
      hasPermission(session, "driver", "VIEW"),
      hasPermission(session, "movement", "CREATE"),
      hasPermission(session, "vehicle", "CREATE"),
      hasPermission(session, "gateEvent", "VIEW"),
      hasPermission(session, "analyticsExport", "EXPORT"),
      hasPermission(session, "auditLog", "VIEW"),
      hasPermission(session, "mediaAsset", "VIEW"),
      prisma.user.findFirst({ where: { id: session.userId, tenantId: session.tenantId }, select: { name: true } }),
    ]);

    if (!canViewDrivers) {
      overview.drivers = {};
      for (const vehicle of overview.vehicles) vehicle.driver = null;
    }

    const name = user?.name ?? "User";
    return NextResponse.json({
      ...overview,
      user: {
        name,
        role: session.roleName,
        initials: name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]!.toUpperCase()).join(""),
      },
      can: { createMovement: canCreateMovement, createVehicle: canCreateVehicle, viewGate: canViewGate, exportReports: canExport, viewAudit: canViewAudit, viewMedia: canViewMedia, viewDrivers: canViewDrivers },
    });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
