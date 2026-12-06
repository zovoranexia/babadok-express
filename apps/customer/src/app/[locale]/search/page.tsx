import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { SearchX, TriangleAlert } from "lucide-react";
import { STOPS, createT, isLocale, localDateKey, stopByCode, type Locale } from "@babadok/shared";
import { SearchForm } from "@/components/search-form";
import { PageHero } from "@/components/page-hero";
import { TripCard } from "@/components/trip-card";
import { searchDepartures } from "@/lib/api";

export const metadata: Metadata = { title: "Search" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function SearchPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<SP> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const sp = await searchParams;

  const today = localDateKey(new Date(), "WITA");
  const from = (one(sp.from) ?? "DIL").toUpperCase();
  const to = (one(sp.to) ?? "KPG").toUpperCase();
  const date = one(sp.date) ?? localDateKey(new Date(Date.now() + 86_400_000), "WITA");
  const returnDate = one(sp.return);
  const pax = Math.min(6, Math.max(1, Number(one(sp.pax) ?? 1) || 1));
  const cls = one(sp.class);
  const operator = one(sp.operator);

  const validStops = !!stopByCode(from) && !!stopByCode(to) && from !== to;

  const base: Record<string, string> = { passengers: String(pax) };
  if (cls) base.class = cls;
  if (operator) base.operator = operator;

  const [outbound, inbound] = await Promise.all([
    validStops ? searchDepartures({ ...base, from, to, date }) : Promise.resolve(null),
    validStops && returnDate ? searchDepartures({ ...base, from: to, to: from, date: returnDate }) : Promise.resolve(null),
  ]);

  const legs = [
    { key: "out", title: `${stopByCode(from)?.city ?? from} → ${stopByCode(to)?.city ?? to}`, data: outbound, from, to, date },
    ...(returnDate ? [{ key: "ret", title: `${stopByCode(to)?.city ?? to} → ${stopByCode(from)?.city ?? from}`, data: inbound, from: to, to: from, date: returnDate }] : []),
  ];

  return (
    <div>
      <PageHero kicker={t("brand.corridor")} title={t("landing.routesTitle")} sub={t("landing.routesSub")} />

      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[320px_1fr]">
        <aside aria-label={t("search.filters")} className="lg:sticky lg:top-28 lg:self-start">
          <SearchForm
            locale={locale}
            variant="side"
            minDate={today}
            defaults={{ from, to, date, returnDate, pax, cls, operator }}
          />
          <p className="mt-3 text-center text-xs text-ink-500">{t("landing.clockNote")}</p>
        </aside>

        <div className="space-y-10">
          {legs.map((leg) => {
            const query = new URLSearchParams({ pax: String(pax), from: leg.from, to: leg.to }).toString();
            const list = leg.data?.departures ?? [];
            return (
              <section key={leg.key} aria-labelledby={`leg-${leg.key}`}>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id={`leg-${leg.key}`} className="font-display text-2xl font-extrabold tracking-tight text-ink-950 sm:text-3xl">
                    {leg.title}
                  </h2>
                  {leg.data ? (
                    <p className="text-sm font-semibold text-ink-500" aria-live="polite">
                      {list.length === 1 ? t("search.resultsOne") : t("search.results", { count: list.length })}
                    </p>
                  ) : null}
                </div>

                {!validStops ? (
                  <Notice icon={<SearchX className="h-6 w-6" />} text={t("search.noResults")} />
                ) : leg.data === null ? (
                  <Notice icon={<TriangleAlert className="h-6 w-6" />} text={t("common.error")} tone="error" />
                ) : list.length === 0 ? (
                  <Notice icon={<SearchX className="h-6 w-6" />} text={t("search.noResults")} />
                ) : (
                  <div className="space-y-4">
                    {list.map((trip) => (
                      <TripCard key={trip.id} trip={trip} locale={locale} pax={pax} fx={leg.data!.fx} query={query} />
                    ))}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function Notice({ icon, text, tone }: { icon: React.ReactNode; text: string; tone?: "error" }) {
  return (
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-center gap-4 rounded-2xl border-2 border-dashed p-8 ${tone === "error" ? "border-danger-500/50 bg-danger-50 text-danger-700" : "border-ink-900/15 bg-white text-ink-700"}`}>
      {icon}
      <p className="font-semibold">{text}</p>
    </div>
  );
}
