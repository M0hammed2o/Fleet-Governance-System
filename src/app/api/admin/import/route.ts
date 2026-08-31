import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth/session";
import { apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { TENANT_IMPORT_TYPES, previewTenantImport, commitTenantImport } from "@/lib/import/tenant-import";

const MAX_CSV_BYTES = 5 * 1024 * 1024;

const requestSchema = z.object({
  type: z.enum(TENANT_IMPORT_TYPES),
  csv: z.string().min(1, "The uploaded file is empty.").max(MAX_CSV_BYTES, "The uploaded file is too large (5MB limit)."),
  mode: z.enum(["preview", "commit"]),
});

export async function POST(request: Request) {
  try {
    const session = await getSession();
    if (!session) throw new ApiError(401, "Not authenticated");

    const parsed = requestSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const result = parsed.data.mode === "preview"
      ? await previewTenantImport(session, parsed.data.type, parsed.data.csv)
      : await commitTenantImport(session, parsed.data.type, parsed.data.csv);

    return NextResponse.json({ result });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
