import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { join } from "node:path";
import { LOCALE_LABELS, createT, formatDateIn, formatDuration, formatTimeIn, type Locale } from "@babadok/shared";
import type { DepartureDto } from "../catalog/catalog.data";

const CRIMSON = "#B3121C";
const CRIMSON_DARK = "#8E0F18";
const GOLD = "#F5B921";
const INK = "#160C0C";
const MUTED = "#6E5B58";
const CREAM = "#FFF8EC";
const LOGO = join(__dirname, "..", "..", "assets", "logo-480.png");

export interface TicketPassenger {
  fullName: string;
  seat: string;
  nationality: string;
  passportMasked: string;
  passportStatus: "PENDING_REVIEW" | "VERIFIED" | "REJECTED";
  ticketCode: string;
}

export interface TicketInput {
  reference: string;
  locale: Locale;
  trip: DepartureDto;
  passengers: TicketPassenger[];
}

const STATUS_STYLE = {
  VERIFIED: { bg: "#DCFCE7", fg: "#166534", key: "ticket.passport.verified" },
  PENDING_REVIEW: { bg: "#FEF3C7", fg: "#92400E", key: "ticket.passport.pending" },
  REJECTED: { bg: "#FEE2E2", fg: "#991B1B", key: "ticket.passport.rejected" },
} as const;

/** One A4 boarding pass per passenger. The QR carries the HMAC-signed ticket code. */
export async function renderTicketPdf(input: TicketInput): Promise<Buffer> {
  const t = createT(input.locale);
  const intl = LOCALE_LABELS[input.locale].intl;
  const { trip } = input;

  const doc = new PDFDocument({ size: "A4", margin: 0, info: { Title: `${t("ticket.title")} ${input.reference}`, Author: "Babadok Express" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
  });

  for (let i = 0; i < input.passengers.length; i++) {
    if (i > 0) doc.addPage();
    const p = input.passengers[i]!;
    const W = doc.page.width;

    // ── header ──
    doc.rect(0, 0, W, 112).fill(CRIMSON);
    doc.rect(0, 112, W, 6).fill(GOLD);
    doc.image(LOGO, 34, 14, { height: 88 });
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(25).text("BABADOK EXPRESS", 138, 30, { characterSpacing: 1 });
    doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(11).text("LIGA NASAUN RUA", 138, 64, { continued: true, characterSpacing: 2 });
    doc.fillColor("#FFFFFF").font("Helvetica").fontSize(11).text(`  ·  ${t("brand.taglineSub")}`, { characterSpacing: 0 });
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(10).text(t("ticket.boardingPass").toUpperCase(), 0, 90, { width: W - 36, align: "right", characterSpacing: 2 });

    // ── route ──
    doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(9).text(`${t("trip.departs").toUpperCase()}`, 36, 144, { characterSpacing: 1.5 });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(30).text(trip.from.city.toUpperCase(), 36, 158);
    doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(trip.from.name, 36, 194);

    // arrow
    doc.save().moveTo(36, 222).lineTo(300, 222).lineWidth(2).strokeColor(GOLD).stroke().restore();
    doc.save().moveTo(300, 214).lineTo(314, 222).lineTo(300, 230).fill(CRIMSON).restore();
    doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(9).text(formatDuration(trip.durationMinutes), 150, 208, { width: 60, align: "center" });

    doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(9).text(`${t("trip.arrives").toUpperCase()}`, 36, 246, { characterSpacing: 1.5 });
    doc.fillColor(INK).font("Helvetica-Bold").fontSize(30).text(trip.to.city.toUpperCase(), 36, 260);
    doc.fillColor(MUTED).font("Helvetica").fontSize(10).text(trip.to.name, 36, 296);

    // ── QR ──
    const qr = await QRCode.toBuffer(p.ticketCode, { margin: 1, width: 360, errorCorrectionLevel: "M", color: { dark: INK, light: "#FFFFFF" } });
    doc.roundedRect(372, 138, 190, 214, 10).lineWidth(2).strokeColor(GOLD).stroke();
    doc.image(qr, 382, 148, { width: 170 });
    doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8).text(t("ticket.scanAtBoarding"), 376, 326, { width: 182, align: "center" });

    // ── times ──
    const boxY = 338;
    const timeBox = (x: number, label: string, iso: string, zone: "WITA" | "TLT") => {
      const other = zone === "WITA" ? "TLT" : "WITA";
      doc.roundedRect(x, boxY, 156, 66, 8).fill(CREAM);
      doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8).text(label.toUpperCase(), x + 12, boxY + 9, { characterSpacing: 1.2 });
      doc.fillColor(CRIMSON).font("Helvetica-Bold").fontSize(21).text(`${formatTimeIn(iso, zone)} ${zone}`, x + 12, boxY + 21);
      doc.fillColor(MUTED).font("Helvetica").fontSize(9).text(`${formatTimeIn(iso, other)} ${other}  ·  ${formatDateIn(iso, zone, intl)}`, x + 12, boxY + 49);
    };
    timeBox(36, t("trip.departs"), trip.departsAt, trip.from.zone);
    timeBox(204, t("trip.arrives"), trip.arrivesAt, trip.to.zone);

    // ── detail grid ──
    const field = (x: number, y: number, label: string, value: string, w = 160) => {
      doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8).text(label.toUpperCase(), x, y, { width: w, characterSpacing: 1.2 });
      doc.fillColor(INK).font("Helvetica-Bold").fontSize(13).text(value, x, y + 12, { width: w });
    };
    field(36, 430, t("ticket.passengerLabel"), p.fullName, 330);
    field(380, 430, t("ticket.seat"), p.seat, 80);
    field(470, 430, t("search.busClass"), t(trip.busClass === "EXECUTIVE" ? "search.executive" : "search.economy"), 100);
    field(36, 474, t("ticket.reference"), input.reference, 160);
    field(204, 474, t("ticket.bus"), trip.busPlate, 160);
    field(380, 474, t("search.operator"), trip.operator.name, 190);
    field(36, 518, t("passenger.nationality"), p.nationality, 160);
    field(204, 518, t("ticket.passportLabel"), p.passportMasked, 160);

    // ── passport status ──
    const st = STATUS_STYLE[p.passportStatus];
    doc.roundedRect(36, 568, W - 72, 34, 8).fill(st.bg);
    doc.fillColor(st.fg).font("Helvetica-Bold").fontSize(12).text(t(st.key), 52, 578, { characterSpacing: 1 });
    if (p.passportStatus !== "VERIFIED") {
      doc.fillColor(st.fg).font("Helvetica").fontSize(9).text(t(p.passportStatus === "REJECTED" ? "ticket.warnRejected" : "ticket.warnPending"), 52, 610, { width: W - 104 });
    }

    // ── border box ──
    const crosses = trip.crossesBorder;
    if (crosses) {
      doc.roundedRect(36, 650, W - 72, 92, 8).lineWidth(1.5).strokeColor(CRIMSON).stroke();
      doc.fillColor(CRIMSON).font("Helvetica-Bold").fontSize(10).text(t("ticket.borderTitle").toUpperCase(), 52, 662, { characterSpacing: 1.5 });
      doc.fillColor(INK).font("Helvetica").fontSize(9.5).text(t("ticket.borderBody"), 52, 680, { width: W - 104, lineGap: 2 });
      const gates = trip.borderStops.map((b) => `${b.name} (~${b.bufferMinutes} min)`).join("   ·   ");
      if (gates) doc.fillColor(MUTED).font("Helvetica-Bold").fontSize(8.5).text(gates, 52, 722, { width: W - 104 });
    }

    // ── footer: tais strip ──
    const fy = 790;
    doc.rect(0, fy, W, 52).fill(CRIMSON_DARK);
    doc.rect(0, fy, W, 3).fill(GOLD);
    doc.rect(0, fy + 49, W, 3).fill(GOLD);
    for (let x = 12; x < W; x += 26) {
      doc.save().moveTo(x, fy + 26).lineTo(x + 10, fy + 14).lineTo(x + 20, fy + 26).lineTo(x + 10, fy + 38).closePath().fill(GOLD).restore();
      doc.save().moveTo(x + 10, fy + 21).lineTo(x + 15, fy + 26).lineTo(x + 10, fy + 31).lineTo(x + 5, fy + 26).closePath().fill(INK).restore();
    }
  }

  doc.end();
  return done;
}
