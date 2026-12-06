import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { PageHero } from "@/components/page-hero";
import { TicketView } from "@/components/ticket-view";

export const metadata: Metadata = { title: "E-Ticket", robots: { index: false } };

export default async function TicketPage({ params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale: raw, ref } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  return (
    <div>
      <PageHero kicker={t("brand.tagline")} title={t("ticket.title")} />
      <div className="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <TicketView locale={locale} reference={decodeURIComponent(ref).toUpperCase()} />
      </div>
    </div>
  );
}
