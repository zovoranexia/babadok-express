import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { PageHero } from "@/components/page-hero";
import { PaymentFlow } from "@/components/payment-flow";

export const metadata: Metadata = { title: "Payment", robots: { index: false } };

export default async function PayPage({ params }: { params: Promise<{ locale: string; ref: string }> }) {
  const { locale: raw, ref } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  return (
    <div>
      <PageHero kicker={t("brand.tagline")} title={t("payment.title")} />
      <div className="mx-auto max-w-6xl px-4 py-10 sm:px-6">
        <PaymentFlow locale={locale} reference={decodeURIComponent(ref).toUpperCase()} />
      </div>
    </div>
  );
}
