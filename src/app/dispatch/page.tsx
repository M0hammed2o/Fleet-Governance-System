import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/authorize";
import { DispatchWorkspace } from "./dispatch-workspace";

/**
 * Dispatch's own home, outside /admin/* — day-to-day operations, not tenant administration
 * (persona audit D1). Authentication and movement:VIEW are resolved server-side before the
 * workspace streams, the same shape as the driver detail page; the APIs behind it enforce the
 * same permission again, so this is the usability layer, never the boundary.
 */
export default async function DispatchPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  if (!(await hasPermission(session, "movement", "VIEW"))) redirect("/dashboard");

  return (
    <Suspense fallback={<main className="p-8 text-[13px] text-ink-3">Loading…</main>}>
      <DispatchWorkspace />
    </Suspense>
  );
}
