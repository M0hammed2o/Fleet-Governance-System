import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth/session";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { markWebNotificationRead } from "@/lib/notifications/web-notices";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await getSession();
    if (!session) throw new ApiError(401, "Not authenticated");
    const { id } = await params;
    if (!/^[A-Za-z0-9:-]{3,240}$/.test(id)) throw new ApiError(400, "Invalid notification identifier.");
    if (!(await markWebNotificationRead(session, id))) throw new ApiError(404, "Notification not found.");
    return NextResponse.json({ ok: true });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
