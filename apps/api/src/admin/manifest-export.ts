import ExcelJS from "exceljs";
import PDFDocument from "pdfkit";
import { formatDateIn, formatTimeIn } from "@babadok/shared";
import type { DepartureDto } from "../catalog/catalog.data";

/**
 * Passenger manifests for border authorities.
 *   Indonesia  — Imigrasi (immigration) and Bea Cukai (customs), PLBN Mota'ain      → Bahasa Indonesia headers
 *   Timor-Leste — Migração (immigration) and Alfândega (customs), Batugade          → Português headers
 *   Internal   — operations copy                                                     → English
 * Every export decrypts passport numbers, so callers MUST be role-checked and audited (see AdminController).
 */

export const AUTHORITIES = ["ID_IMIGRASI", "ID_BEA_CUKAI", "TL_MIGRACAO", "TL_ALFANDEGA", "INTERNAL"] as const;
export type Authority = (typeof AUTHORITIES)[number];
export type ExportFormat = "csv" | "xlsx" | "pdf";

export interface ManifestRow {
  seat: string;
  fullName: string;
  passportNumber: string;
  passportExpiry: string;
  nationality: string;
  fromCode: string;
  toCode: string;
  reference: string;
  verification: "VERIFIED" | "PENDING_REVIEW" | "REJECTED";
  boarding: "NOT_BOARDED" | "BOARDED" | "NO_SHOW" | "HELD_AT_CUSTOMS";
}

export interface ManifestMeta {
  trip: DepartureDto;
  authority: Authority;
  generatedBy: string;
  generatedAt: Date;
}

type Lang = "id" | "pt" | "en";
interface Spec {
  lang: Lang;
  title: string;
  authorityName: string;
  gate: string;
  headers: string[];
  customsColumn: boolean;
}

const T = {
  id: { verification: { VERIFIED: "Terverifikasi", PENDING_REVIEW: "Menunggu pemeriksaan", REJECTED: "Ditolak" }, boarding: { NOT_BOARDED: "Belum naik", BOARDED: "Sudah naik", NO_SHOW: "Tidak hadir", HELD_AT_CUSTOMS: "Ditahan di bea cukai" } },
  pt: { verification: { VERIFIED: "Verificado", PENDING_REVIEW: "Em análise", REJECTED: "Rejeitado" }, boarding: { NOT_BOARDED: "Não embarcou", BOARDED: "Embarcou", NO_SHOW: "Não compareceu", HELD_AT_CUSTOMS: "Retido na alfândega" } },
  en: { verification: { VERIFIED: "Verified", PENDING_REVIEW: "Pending review", REJECTED: "Rejected" }, boarding: { NOT_BOARDED: "Not boarded", BOARDED: "Boarded", NO_SHOW: "No-show", HELD_AT_CUSTOMS: "Held at customs" } },
} as const;

const HEADERS: Record<Lang, string[]> = {
  id: ["No", "Nama Lengkap (sesuai paspor)", "Nomor Paspor", "Kewarganegaraan", "Masa Berlaku Paspor", "Asal", "Tujuan", "Kursi", "Kode Pemesanan", "Status Verifikasi", "Status Naik Bus"],
  pt: ["N.º", "Nome completo (como no passaporte)", "N.º do passaporte", "Nacionalidade", "Validade do passaporte", "Origem", "Destino", "Lugar", "Referência", "Estado da verificação", "Estado de embarque"],
  en: ["No", "Full name (as in passport)", "Passport number", "Nationality", "Passport expiry", "From", "To", "Seat", "Booking ref", "Verification", "Boarding"],
};
const DECLARATION: Record<Lang, string> = { id: "Deklarasi Barang Bawaan", pt: "Declaração de bens", en: "Goods declaration" };

export function specFor(a: Authority): Spec {
  switch (a) {
    case "ID_IMIGRASI":
      return { lang: "id", title: "Manifes Penumpang Lintas Batas", authorityName: "Direktorat Jenderal Imigrasi", gate: "PLBN Mota'ain", headers: HEADERS.id, customsColumn: false };
    case "ID_BEA_CUKAI":
      return { lang: "id", title: "Manifes Penumpang Lintas Batas", authorityName: "Direktorat Jenderal Bea dan Cukai", gate: "PLBN Mota'ain", headers: [...HEADERS.id, DECLARATION.id], customsColumn: true };
    case "TL_MIGRACAO":
      return { lang: "pt", title: "Manifesto de Passageiros Transfronteiriço", authorityName: "Serviço de Migração de Timor-Leste", gate: "Batugade", headers: HEADERS.pt, customsColumn: false };
    case "TL_ALFANDEGA":
      return { lang: "pt", title: "Manifesto de Passageiros Transfronteiriço", authorityName: "Autoridade Alfandegária de Timor-Leste", gate: "Batugade", headers: [...HEADERS.pt, DECLARATION.pt], customsColumn: true };
    default:
      return { lang: "en", title: "Passenger manifest", authorityName: "Babadok Express — operations", gate: "—", headers: HEADERS.en, customsColumn: false };
  }
}

/**
 * Spreadsheet-formula injection guard: a cell that starts with = + - @ (or a control char) is executed as a formula by
 * Excel/Sheets. A traveller controls their own name, so we neutralise such cells with a leading apostrophe.
 */
export function safeCell(v: string): string {
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

const csvEscape = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replaceAll('"', '""')}"` : v);

export function cells(row: ManifestRow, i: number, spec: Spec): string[] {
  const t = T[spec.lang];
  const base = [String(i + 1), row.fullName, row.passportNumber, row.nationality, row.passportExpiry, row.fromCode, row.toCode, row.seat, row.reference, t.verification[row.verification], t.boarding[row.boarding]];
  return (spec.customsColumn ? [...base, ""] : base).map((c, idx) => (idx === 0 ? c : safeCell(c)));
}

const sortRows = (rows: ManifestRow[]) => [...rows].sort((a, b) => parseInt(a.seat) - parseInt(b.seat) || a.seat.localeCompare(b.seat));

/** UTF-8 with BOM and CRLF so Excel opens accented names (Gusmão, José) correctly. */
export function toCsv(authority: Authority, rows: ManifestRow[]): Buffer {
  const spec = specFor(authority);
  const lines = [spec.headers, ...sortRows(rows).map((r, i) => cells(r, i, spec))].map((l) => l.map(csvEscape).join(","));
  return Buffer.from("﻿" + lines.join("\r\n") + "\r\n", "utf8");
}

function metaLines(m: ManifestMeta, count: number): Array<[string, string]> {
  const spec = specFor(m.authority);
  const { trip } = m;
  const intl = spec.lang === "id" ? "id-ID" : spec.lang === "pt" ? "pt-PT" : "en-GB";
  return [
    [spec.authorityName, spec.gate],
    ["Trip", `${trip.id}`],
    ["Route", `${trip.from.name} (${trip.from.city}) → ${trip.to.name} (${trip.to.city})`],
    ["Departs", `${formatDateIn(trip.departsAt, trip.from.zone, intl)} ${formatTimeIn(trip.departsAt, trip.from.zone)} ${trip.from.zone} / ${formatTimeIn(trip.departsAt, trip.from.zone === "WITA" ? "TLT" : "WITA")} ${trip.from.zone === "WITA" ? "TLT" : "WITA"}`],
    ["Bus", `${trip.busPlate} · ${trip.operator.name}`],
    ["Passengers", String(count)],
    ["Generated", `${m.generatedAt.toISOString()} by ${m.generatedBy}`],
  ];
}

export async function toXlsx(m: ManifestMeta, rows: ManifestRow[]): Promise<Buffer> {
  const spec = specFor(m.authority);
  const wb = new ExcelJS.Workbook();
  wb.creator = "Babadok Express";
  wb.created = m.generatedAt;
  const ws = wb.addWorksheet("Manifest", { views: [{ state: "frozen", ySplit: 10 }], pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });

  ws.addRow([spec.title.toUpperCase()]).font = { bold: true, size: 14, color: { argb: "FFB3121C" } };
  ws.addRow([]);
  for (const [k, v] of metaLines(m, rows.length)) {
    const r = ws.addRow([k, v]);
    r.getCell(1).font = { bold: true };
  }
  ws.addRow([]);
  const header = ws.addRow(spec.headers);
  header.eachCell((c) => {
    c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFB3121C" } };
    c.alignment = { vertical: "middle", wrapText: true };
  });
  sortRows(rows).forEach((r, i) => ws.addRow(cells(r, i, spec)));
  ws.columns.forEach((col, i) => (col.width = [6, 34, 18, 16, 16, 8, 8, 7, 14, 20, 20, 26][i] ?? 16));
  // Passport numbers are text, never numbers (leading zeros, "E" in the middle).
  ws.getColumn(3).numFmt = "@";
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export async function toPdf(m: ManifestMeta, rows: ManifestRow[]): Promise<Buffer> {
  const spec = specFor(m.authority);
  const doc = new PDFDocument({ size: "A4", layout: "landscape", margin: 28, info: { Title: spec.title, Author: "Babadok Express" } });
  const chunks: Buffer[] = [];
  doc.on("data", (c: Buffer) => chunks.push(c));
  const done = new Promise<Buffer>((res, rej) => {
    doc.on("end", () => res(Buffer.concat(chunks)));
    doc.on("error", rej);
  });

  const W = doc.page.width - 56;
  const weights = spec.customsColumn ? [4, 24, 13, 8, 11, 5, 5, 5, 10, 13, 12, 16] : [4, 26, 14, 9, 12, 6, 6, 6, 11, 14, 14];
  const total = weights.reduce((a, b) => a + b, 0);
  const widths = weights.map((w) => (w / total) * W);
  const sorted = sortRows(rows);
  const t = T[spec.lang];

  const header = () => {
    doc.rect(28, 28, W, 40).fill("#B3121C");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(14).text(spec.title.toUpperCase(), 38, 36, { width: W - 20 });
    doc.font("Helvetica").fontSize(8.5).text(`${spec.authorityName} · ${spec.gate}`, 38, 54);
    doc.fillColor("#160C0C");
    let y = 76;
    for (const [k, v] of metaLines(m, rows.length).slice(1)) {
      doc.font("Helvetica-Bold").fontSize(7.5).text(`${k}: `, 28, y, { continued: true }).font("Helvetica").text(v);
      y += 10;
    }
    return y + 6;
  };
  const tableHead = (y: number) => {
    let x = 28;
    doc.rect(28, y, W, 16).fill("#160C0C");
    doc.fillColor("#FFFFFF").font("Helvetica-Bold").fontSize(6.5);
    spec.headers.forEach((h, i) => {
      doc.text(h, x + 2, y + 5, { width: widths[i]! - 4, height: 10, ellipsis: true });
      x += widths[i]!;
    });
    return y + 16;
  };

  let y = tableHead(header());
  sorted.forEach((r, i) => {
    if (y > doc.page.height - 50) {
      doc.addPage();
      y = tableHead(28);
    }
    if (i % 2 === 0) doc.rect(28, y, W, 15).fill("#FBF0D9");
    doc.fillColor("#160C0C").font("Helvetica").fontSize(7);
    let x = 28;
    const row = [String(i + 1), r.fullName, r.passportNumber, r.nationality, r.passportExpiry, r.fromCode, r.toCode, r.seat, r.reference, t.verification[r.verification], t.boarding[r.boarding], ...(spec.customsColumn ? [""] : [])];
    row.forEach((c, ci) => {
      doc.text(c, x + 2, y + 4, { width: widths[ci]! - 4, height: 10, ellipsis: true });
      x += widths[ci]!;
    });
    y += 15;
  });
  doc.fillColor("#6E5B58").fontSize(7).text(`${sorted.length} / ${rows.length}`, 28, doc.page.height - 30);
  doc.end();
  return done;
}

export const CONTENT_TYPE: Record<ExportFormat, string> = {
  csv: "text/csv; charset=utf-8",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  pdf: "application/pdf",
};
