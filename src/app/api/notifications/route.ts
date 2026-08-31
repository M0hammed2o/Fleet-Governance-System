import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { listWebNotifications } from "@/lib/notifications/web-notices";

export async function GET(request: Request) {
  try {
    const session = await getSession();
    if (!session) throw new ApiError(401, "Not authenticated");
    const page = Math.max(1, Number(new URL(request.url).searchParams.get("page") ?? "1") || 1);
    return NextResponse.json(await listWebNotifications(session, page), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
