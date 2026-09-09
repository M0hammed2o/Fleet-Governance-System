import { runJobRoute } from "@/lib/jobs/job-route";
import { deliverBackupTransfersJob } from "@/lib/jobs/jobs";

export async function POST(request: Request) {
  return runJobRoute(request, deliverBackupTransfersJob);
}
