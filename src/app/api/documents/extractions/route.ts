import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse, ApiError } from "@/lib/auth/api-guard";
import {
  queueDocumentExtraction,
  listDocumentExtractions,
  UnsupportedMediaOwnerTypeError,
  MediaAssetForExtractionNotFoundError,
} from "@/lib/repositories/document-extraction-repository";
import { queueDocumentExtractionSchema, documentExtractionStatusSchema } from "@/lib/validation/document-extraction";

export async function GET(request: Request) {
  try {
    const session = await requireApiSession();
    const url = new URL(request.url);
    const statusParam = url.searchParams.get("status");
    const status = statusParam ? documentExtractionStatusSchema.parse(statusParam) : undefined;
    const extractions = await listDocumentExtractions(session, { status });
    return NextResponse.json({ extractions });
  } catch (err) {
    return apiErrorResponse(err);
  }
}

export async function POST(request: Request) {
  try {
    const session = await requireApiSession();
    const body = await request.json().catch(() => null);
    const parsed = queueDocumentExtractionSchema.safeParse(body);
    if (!parsed.success) throw new ApiError(400, parsed.error.issues[0]?.message ?? "Invalid input");

    const extraction = await queueDocumentExtraction(session, parsed.data.mediaAssetId);
    return NextResponse.json({ extraction });
  } catch (err) {
    if (err instanceof MediaAssetForExtractionNotFoundError) return apiErrorResponse(new ApiError(404, err.message));
    if (err instanceof UnsupportedMediaOwnerTypeError) return apiErrorResponse(new ApiError(400, err.message));
    return apiErrorResponse(err);
  }
}
