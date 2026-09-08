import { runJobRoute } from "@/lib/jobs/job-route";
import { generateDocumentExpiryNotificationsJob } from "@/lib/jobs/jobs";

export async function POST(request: Request) {
  return runJobRoute(request, generateDocumentExpiryNotificationsJob);
}
