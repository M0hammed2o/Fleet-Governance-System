import "server-only";
import PDFDocument from "pdfkit";

type SummaryForReport = Awaited<ReturnType<typeof import("@/lib/repositories/pilot-governance-summary-repository").getPilotGovernanceSummary>>;

function label(value: string) {
  return value.replaceAll("_", " ").replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase().replace(/(^|\s)\S/g, (match) => match.toUpperCase());
}

/**
 * Same PDFKit conventions as governance-analytics-pdf.ts (heading/line
 * helpers, page-break handling, footer pagination) — a distinct renderer
 * because this report presents a different, customer-facing field set
 * (fleet size, driver count, compliance-document exposure) that the
 * internal Governance Analytics Report never covers.
 */
export async function renderPilotGovernanceSummaryPdf(summary: SummaryForReport, generatedBy: string, generatedAt = new Date()): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50, bufferPages: true, compress: false, info: { Title: `Pilot Governance Summary — ${summary.tenant.name}`, Author: summary.tenant.name } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));

    const pageBottom = () => doc.page.height - 75;
    const ensureSpace = (height = 80) => { if (doc.y + height > pageBottom()) doc.addPage(); };
    const heading = (text: string) => {
      ensureSpace(45);
      doc.moveDown(0.6).font("Helvetica-Bold").fontSize(13).fillColor("#0f172a").text(text);
      doc.moveDown(0.35);
    };
    const line = (name: string, value: unknown) => {
      ensureSpace(22);
      doc.font("Helvetica-Bold").fontSize(9).fillColor("#334155").text(`${name}: `, { continued: true });
      doc.font("Helvetica").fillColor("#0f172a").text(value == null || value === "" ? "Not available" : String(value));
    };

    doc.font("Helvetica-Bold").fontSize(20).fillColor("#0f172a").text("Pilot Governance Summary");
    doc.moveDown(0.3).font("Helvetica").fontSize(10).fillColor("#475569").text(summary.tenant.name);
    doc.text(`Reporting period: ${summary.period.startDate} to ${summary.period.endDate} (${summary.tenant.timezone})`);
    doc.text(`Generated: ${generatedAt.toISOString()} by ${generatedBy}`);
    doc.moveDown(0.8);
    const noticeTop = doc.y;
    doc.roundedRect(50, noticeTop, doc.page.width - 100, 66, 5).fillAndStroke("#fff7ed", "#fdba74");
    doc.fillColor("#9a3412").font("Helvetica-Bold").fontSize(9).text("Human review required", 62, noticeTop + 11, { width: doc.page.width - 124 });
    doc.font("Helvetica").text("Risk indicators and discrepancies are deterministic prompts for authorised review, not findings of fraud, misconduct, dishonesty, or guilt.", 62, noticeTop + 27, { width: doc.page.width - 124 });
    doc.y = noticeTop + 66;

    heading("Data quality and provider-availability disclosure");
    line("Overall data-quality status", summary.dataQuality.status);
    line("Statement", summary.dataQuality.statement);
    line("Applied filters", Object.keys(summary.filters).length ? JSON.stringify(summary.filters) : "No optional filters applied");

    heading("Fleet and staff");
    line("Fleet size", summary.fleet.fleetSize);
    line("Driver count", summary.fleet.driverCount);
    line("Tracked vehicles", summary.fleet.trackedVehicleCount);
    line("Tracker coverage", summary.fleet.trackerCoveragePercent != null ? `${summary.fleet.trackerCoveragePercent}%` : "Not available");

    heading("Movements");
    line("Total", summary.movements.total);
    line("Approved", summary.movements.approved);
    line("Denied", summary.movements.denied);
    line("Completed", summary.movements.completed);
    line("Late departures", summary.movements.lateDepartures);
    line("Late returns", summary.movements.lateReturns);
    line("Unauthorised movement detections", summary.movements.unauthorisedMovementDetections);

    heading("Compliance and documents");
    line("Total documents on file", summary.compliance.totalDocuments);
    line("Expired documents", summary.compliance.expiredDocuments);
    line(`Expiring within ${summary.compliance.documentExpiryWarningDays} days`, summary.compliance.expiringWithinWarningWindow);
    line("Gate overrides and denied movements", summary.compliance.gateOverridesAndDeniedMovements);
    line("Checklist failures by category", summary.compliance.checklistFailures.map((item) => `${label(item.category)}: ${item.count}`).join("; ") || "None");

    heading("Tracker coverage and discrepancies");
    line("Tracker data quality", summary.trackerAndDiscrepancies.dataQuality);
    line("Active", summary.trackerAndDiscrepancies.activeCount);
    line("Stale or unavailable", summary.trackerAndDiscrepancies.staleOrUnavailableCount);
    line("Limitation", summary.trackerAndDiscrepancies.limitation);
    line("Discrepancies by category", summary.trackerAndDiscrepancies.discrepanciesByCategory.map((item) => `${label(item.category)}: ${item.count}`).join("; ") || "None");

    heading("Exceptions and investigations");
    line("Open exceptions", summary.exceptions.open);
    line("Critical and high exceptions", summary.exceptions.criticalAndHigh);
    line("Reconciliation discrepancies", summary.exceptions.reconciliationDiscrepancies);
    line("Investigation cases by status", JSON.stringify(summary.investigations.byStatus));
    line("Overdue investigation tasks", summary.investigations.overdueTasks);
    line("Confidentiality", summary.investigations.confidentialityStatement);

    heading("High-risk vehicles, drivers and sites");
    line("Vehicles with repeated exceptions", summary.highRisk.vehiclesWithRepeatedExceptions);
    line("Drivers with repeated review indicators", summary.highRisk.driversWithRepeatedReviewIndicators);
    line("Sites/gates with unusual activity", summary.highRisk.sitesOrGatesWithUnusualActivity);
    if (summary.highRisk.indicators.length === 0) {
      ensureSpace(20);
      doc.font("Helvetica").fontSize(9).fillColor("#475569").text("No persisted indicators matched the selected reporting period and filters.");
    }
    for (const indicator of summary.highRisk.indicators) {
      ensureSpace(90);
      doc.font("Helvetica-Bold").fontSize(10).fillColor("#0f172a").text(`${indicator.title} — ${indicator.severity}`);
      doc.font("Helvetica").fontSize(9).fillColor("#334155").text(`Subject: ${indicator.subjectType} ${indicator.subjectLabel}; occurrences: ${indicator.occurrenceCount}; status: ${indicator.status}; data quality: ${indicator.dataQuality}`);
      doc.text(indicator.explanation, { width: doc.page.width - 100 });
      doc.moveDown(0.4);
    }

    const pageCount = doc.bufferedPageRange().count;
    for (let index = 0; index < pageCount; index += 1) {
      doc.switchToPage(index);
      doc.font("Helvetica").fontSize(8).fillColor("#64748b").text(`Pilot Governance Summary • ${summary.period.startDate} to ${summary.period.endDate} • Page ${index + 1} of ${pageCount}`, 50, doc.page.height - 65, { width: doc.page.width - 100, align: "center", lineBreak: false });
    }
    doc.end();
  });
}
