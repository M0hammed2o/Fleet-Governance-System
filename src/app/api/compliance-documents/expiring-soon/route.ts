import { NextResponse } from "next/server";
import { requireApiSession, apiErrorResponse } from "@/lib/auth/api-guard";
import { listExpiringComplianceDocuments } from "@/lib/repositories/compliance-document-repository";

export async function GET() {
  try {
    const session = await requireApiSession();
    const documents = await listExpiringComplianceDocuments(session);
    return NextResponse.json({ documents });
  } catch (err) {
    return apiErrorResponse(err);
  }
}
