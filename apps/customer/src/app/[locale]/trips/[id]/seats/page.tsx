import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { SeatMap } from "@/components/seat-map";
import { PageHero } from "@/components/page-hero";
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
      <PageHero kicker={`${res.departure.from.city} → ${res.departure.to.city}`} title={t("seat.title")} />
      <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
        <SeatMap locale={locale} trip={res.departure} fx={res.fx} pax={pax} />
      </div>
    </div>
  );
}
