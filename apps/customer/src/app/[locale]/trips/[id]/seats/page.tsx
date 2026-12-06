import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { SeatMap } from "@/components/seat-map";
import { TaisBand } from "@/components/tais-band";
import { getDeparture } from "@/lib/api";

export const metadata: Metadata = { title: "Seats" };

export default async function SeatsPage({ params, searchParams }: { params: Promise<{ locale: string; id: string }>; searchParams: Promise<{ pax?: string; from?: string; to?: string }> }) {
  const { locale: raw, id } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const { pax: paxRaw, from, to } = await searchParams;
  const pax = Math.min(6, Math.max(1, Number(paxRaw ?? 1) || 1));

  const res = await getDeparture(decodeURIComponent(id), from, to);
  if (!res) notFound();

  return (
    <div>
      <div className="tais-backdrop text-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <p className="font-display text-sm font-bold uppercase tracking-[0.22em] text-gold-300">{t("brand.tagline")}</p>
          <h1 className="mt-1 font-display text-4xl font-extrabold uppercase sm:text-5xl">{t("seat.title")}</h1>
        </div>
        <TaisBand />
      </div>
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <SeatMap locale={locale} trip={res.departure} fx={res.fx} pax={pax} />
      </div>
    </div>
  );
}
