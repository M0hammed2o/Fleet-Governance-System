import { redirect } from "next/navigation";

/**
 * The movement workspace moved to /dispatch — dispatch is day-to-day operations, not tenant
 * administration, and the dispatcher needed a home that is not an /admin/* URL (persona audit
 * D1). This redirect keeps every existing link, bookmark and nav entry working, and there is
 * still only one page and one API behind it.
 */
export default function AdminMovementsPage() {
  redirect("/dispatch");
}
