import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { FleetUIView } from "@/components/fleet-ui/fleet-ui-view";

/** Vehicles (approved v0.3 design). Adding vehicles and the plain register stay at /admin/vehicles/register. */
export default async function VehiclesPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword) redirect("/change-password");
  if (!(await hasPermission(session, "vehicle", "VIEW"))) redirect("/dashboard/operations");
  return (
    <Suspense fallback={null}>
      <FleetUIView route="vehicles" />
    </Suspense>
  );
}
