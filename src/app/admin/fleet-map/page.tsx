import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { FleetMapExperience } from "@/components/fleet-ui/fleet-map-experience";

/** Fleet Map (v0.3 design). Positions come from stored tracker events; simulated ones are labelled as such. */
export default async function FleetMapPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const session = await getSession();
  if (!session) redirect("/login");
  if (session.mustChangePassword) redirect("/change-password");
  if (!(await hasPermission(session, "telematics", "VIEW"))) redirect("/dashboard");
  const vehicle = (await searchParams).vehicle;
  return <FleetMapExperience initialVehicleId={typeof vehicle === "string" ? vehicle : null} />;
}
