import PDFDocument from "pdfkit";
import QRCode from "qrcode";
import { join } from "node:path";
import { LOCALE_LABELS, createT, formatDateIn, formatDuration, formatTimeIn, type Locale } from "@babadok/shared";
import type { DepartureDto } from "../catalog/catalog.data";

// Babadok palette: royal blue + navy for structure, the flame orange as the single accent.
const CRIMSON = "#174DB4"; // primary blue (name kept to keep the layout code below unchanged)
const CRIMSON_DARK = "#0E2D6B";
const GOLD = "#FF944B";
const INK = "#0B1530";
const MUTED = "#5B6B8A";
const CREAM = "#F5F8FC";
const LOGO = join(__dirname, "..", "..", "assets", "logo-header.png");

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
    doc.rect(0, 0, W, 112).fill(CRIMSON_DARK);
    doc.rect(0, 112, W, 6).fill(GOLD);
    doc.image(LOGO, 36, 16, { width: 270 });
    doc.fillColor(GOLD).font("Helvetica-Bold").fontSize(10).text(t("brand.tagline").toUpperCase(), 38, 92, { characterSpacing: 2 });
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

    // ── footer: contact line on the brand blue ──
    const fy = 790;
    doc.rect(0, fy, W, 52).fill(CRIMSON_DARK);
    doc.rect(0, fy, W, 3).fill(GOLD);
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(9).text("WhatsApp  +670 7783 2999   ·   +670 7604 3777   ·   +62 896 6928 4879", 0, fy + 17, { width: W, align: "center", characterSpacing: 0.4 });
    doc.fillColor(GOLD).font("Helvetica").fontSize(8.5).text("babadokexpress2022@gmail.com   ·   Instagram @babadokexpressofficial", 0, fy + 32, { width: W, align: "center" });
  }

  doc.end();
  return done;
}
