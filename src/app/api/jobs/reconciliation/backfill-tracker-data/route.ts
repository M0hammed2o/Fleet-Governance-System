import { runJobRoute } from "@/lib/jobs/job-route";
import { backfillTrackerReconciliationsJob } from "@/lib/jobs/jobs";

export async function POST(request: Request) {
  return runJobRoute(request, backfillTrackerReconciliationsJob);
}
