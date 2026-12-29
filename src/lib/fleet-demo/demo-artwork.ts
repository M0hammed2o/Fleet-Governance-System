import path from "node:path";
import PDFDocument from "pdfkit";
import sharp from "sharp";
import { pickRenderColour, resolveFleetType } from "../fleet-ui/vehicle-types";

/**
 * Generated pictures and documents for the fictional demo tenants. Every file says "SIMULATED" in
 * its own pixels, so it stays honest when it is opened or downloaded outside the app. Vehicle
 * pictures reuse the approved v0.3 category renders; nothing here is a photograph.
 */
const esc = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const W = 1200;
const HGT = 800;

function frame(input: { title: string; lines: [string, string]; body: string; background?: string }) {
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HGT}" font-family="DejaVu Sans, Arial, sans-serif">
    ${input.background ?? ""}${input.body}
    <rect width="${W}" height="64" fill="#16181B"/><rect width="10" height="64" fill="#FF5B14"/>
    <text x="32" y="41" fill="#fff" font-size="25" font-weight="700">${esc(input.title)}</text>
    <text x="${W - 28}" y="41" fill="#FF9A6B" font-size="21" font-weight="700" text-anchor="end">SIMULATED DEMO EVIDENCE</text>
    <rect y="${HGT - 92}" width="${W}" height="92" fill="#16181B" fill-opacity="0.92"/>
    <text x="32" y="${HGT - 54}" fill="#fff" font-size="23" font-weight="700">${esc(input.lines[0])}</text>
    <text x="32" y="${HGT - 22}" fill="#C9CCD1" font-size="19">${esc(input.lines[1])}</text></svg>`);
}

const FLOOR = `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#EEF0F2"/><stop offset="0.62" stop-color="#DDE0E4"/><stop offset="0.63" stop-color="#C3C7CC"/><stop offset="1" stop-color="#AEB3B9"/></linearGradient></defs><rect width="${W}" height="${HGT}" fill="url(#g)"/>`;

export interface EvidenceCaption { title: string; lines: [string, string] }

/** The vehicle at the gate; `damage` marks the reported area. */
export async function vehicleEvidence(vehicle: { bodyType: string | null; category: string; colour: string | null }, caption: EvidenceCaption, damage: boolean): Promise<Buffer> {
  const type = resolveFleetType(vehicle.bodyType, vehicle.category).type ?? "panel_van";
  const file = path.join(process.cwd(), "public/fleet-ui/vehicles", `${type}-${pickRenderColour(type, vehicle.colour)}.webp`);
  const render = await sharp(file).resize({ width: 1080, height: 560, fit: "inside" }).png().toBuffer();
  const meta = await sharp(render).metadata();
  const left = Math.round((W - meta.width!) / 2);
  const top = Math.round(88 + (600 - meta.height!) / 2);
  const cx = left + Math.round(meta.width! * 0.74);
  const cy = top + Math.round(meta.height! * 0.52);
  const mark = damage
    ? `<g transform="translate(${cx} ${cy})"><path d="M-46 14 L38 -20 M-38 26 L46 -6 M-20 34 L30 14" stroke="#3a3d42" stroke-width="5" stroke-linecap="round" opacity="0.85"/><ellipse rx="88" ry="66" fill="none" stroke="#E5231B" stroke-width="8"/><text y="-82" fill="#E5231B" font-size="24" font-weight="700" text-anchor="middle">REPORTED AREA</text></g>`
    : "";
  return sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${HGT}">${FLOOR}</svg>`))
    .composite([{ input: render, left, top }, { input: frame({ ...caption, body: mark }), left: 0, top: 0 }])
    .jpeg({ quality: 80 })
    .toBuffer();
}

/** Trailer doors with a bolt seal carrying the recorded number. */
export async function sealEvidence(seal: string, caption: EvidenceCaption, matches: boolean): Promise<Buffer> {
  const colour = matches ? "#1E8E4E" : "#E5231B";
  const body = `<rect x="130" y="96" width="460" height="600" rx="8" fill="#E9EBEE" stroke="#8D939B" stroke-width="6"/><rect x="610" y="96" width="460" height="600" rx="8" fill="#E9EBEE" stroke="#8D939B" stroke-width="6"/>
    <rect x="520" y="96" width="18" height="600" fill="#8D939B"/><rect x="662" y="96" width="18" height="600" fill="#8D939B"/><rect x="470" y="360" width="260" height="34" rx="10" fill="#5B6068"/>
    <rect x="588" y="330" width="24" height="150" rx="8" fill="#C9CCD1" stroke="#5B6068" stroke-width="3"/><rect x="450" y="470" width="300" height="104" rx="16" fill="#FF5B14" stroke="#B83A00" stroke-width="5"/>
    <text x="600" y="536" font-size="42" font-weight="700" fill="#fff" text-anchor="middle">${esc(seal)}</text>
    <rect x="340" y="604" width="520" height="54" rx="8" fill="#fff"/>
    <text x="600" y="640" font-size="28" font-weight="700" fill="${colour}" text-anchor="middle">${matches ? "Matches the approved trip" : "Does not match the approved trip"}</text>`;
  return sharp(frame({ ...caption, body, background: FLOOR })).jpeg({ quality: 82 }).toBuffer();
}

/** A one-page record. Deliberately does not imitate any official document layout. */
export function simulatedDocument(title: string, rows: Array<[string, string]>, at: Date): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 56, info: { Title: title, Author: "Fleet Governance demo data (simulated)", CreationDate: at } });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.rect(0, 0, doc.page.width, 74).fill("#16181B").rect(0, 74, doc.page.width, 5).fill("#FF5B14");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(17).text("Fleet Governance by GenBridge", 56, 28);
    doc.fillColor("#B83A00").fontSize(12).text("SIMULATED DEMONSTRATION RECORD: NOT AN OFFICIAL DOCUMENT", 56, 108);
    doc.fillColor("#16181B").fontSize(22).text(title, 56, 136);
    let y = 190;
    for (const [label, value] of rows) {
      doc.font("Helvetica").fontSize(10).fillColor("#6B7178").text(label, 56, y);
      doc.font("Helvetica-Bold").fontSize(12).fillColor("#16181B").text(value, 220, y - 1, { width: 318 });
      y = Math.max(doc.y, y + 14) + 12;
    }
    doc.font("Helvetica").fontSize(9).fillColor("#6B7178").text("Every company, person, vehicle and number in this record is fictional.", 56, y + 20);
    doc.end();
  });
}
