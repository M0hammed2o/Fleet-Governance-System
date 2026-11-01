import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { FleetUIView } from "@/components/fleet-ui/fleet-ui-view";
import OperationsSummaryPage from "./operations/page";

/**
 * Fleet Overview (approved v0.3 design). The previous management dashboard
 * lives on unchanged at /dashboard/operations, which also keeps serving the
 * role portal for users without vehicle + driver access (rendered here too).
 */
export default async function DashboardPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword) redirect("/change-password");
  const [canViewDrivers, canViewVehicles] = await Promise.all([hasPermission(session, "driver", "VIEW"), hasPermission(session, "vehicle", "VIEW")]);
  // Rendered in place (not redirected) so sign-in still lands on /dashboard;
  // that page shows the role portal for users without fleet access.
  if (!canViewDrivers || !canViewVehicles) return <OperationsSummaryPage />;
  return (
    <Suspense fallback={null}>
      <FleetUIView route="dashboard" />
    </Suspense>
  );
}
