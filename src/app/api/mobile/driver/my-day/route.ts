import { NextResponse } from "next/server";
import { requireMobilePermission, mobileApiErrorResponse } from "@/lib/mobile/mobile-api-guard";
import { getDriverMyDay } from "@/lib/driver/my-day";

/**
 * The driver's own day. The only endpoint driverSelfService:VIEW unlocks.
 *
 * There is no id parameter by design: the Driver record is resolved from the signed-in user's
 * own link inside their tenant (lib/driver/my-day.ts), so a driver cannot read anyone else's
 * day, and a user in another company cannot reach this one's data at all. Read-only — this
 * route has no POST.
 */
export async function GET(request: Request) {
  try {
    const session = await requireMobilePermission(request, "driverSelfService", "VIEW");
    const myDay = await getDriverMyDay(session);
    if (!myDay)
      return NextResponse.json(
        {
          error:
            "Your account is not linked to a driver record yet. Ask your administrator to link it.",
          code: "DRIVER_NOT_LINKED",
        },
        { status: 404 },
      );
    return NextResponse.json(myDay);
  } catch (error) {
    return mobileApiErrorResponse(error);
  }
}
