import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { AccountList } from "@/components/account-list";
import { PageHero } from "@/components/page-hero";

export const metadata: Metadata = { title: "My trips", robots: { index: false } };

export default async function AccountPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  return (
    <div>
      <PageHero kicker={t("brand.tagline")} title={t("account.title")} sub={t("account.subtitle")} />
      <div className="mx-auto max-w-4xl px-4 py-10 sm:px-6">
        <AccountList locale={locale} />
      </div>
    </div>
  );
}
