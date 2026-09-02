import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import {
  reviewDocumentExtraction,
  ExtractionNotFoundError,
  ExtractionNotReviewableError,
} from "@/lib/repositories/document-extraction-repository";
import { reviewDocumentExtractionSchema } from "@/lib/validation/document-extraction";

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await requireApiSession();
    const { id } = await params;
    const body = await request.json().catch(() => null);
    const parsed = reviewDocumentExtractionSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const { extraction, authoritativeChanges } = await reviewDocumentExtraction(session, id, parsed.data.decisions);
    return NextResponse.json({ extraction, authoritativeChanges });
  } catch (err) {
    if (err instanceof ExtractionNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    if (err instanceof ExtractionNotReviewableError) return apiErrorResponse(new ApiError(409, err.message));
    return apiErrorResponse(err);
  }
}
