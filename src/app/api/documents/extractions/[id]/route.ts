import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import { getDocumentExtractionInTenant, ExtractionNotFoundError } from "@/lib/repositories/document-extraction-repository";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const extraction = await getDocumentExtractionInTenant(session, id);
    return NextResponse.json({ extraction });
  } catch (err) {
    if (err instanceof ExtractionNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    return apiErrorResponse(err);
  }
}
