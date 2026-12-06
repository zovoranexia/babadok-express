import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { SearchX, TriangleAlert } from "lucide-react";
import { STOPS, createT, isLocale, localDateKey, stopByCode, type Locale } from "@babadok/shared";
import { SearchForm } from "@/components/search-form";
import { TaisBand } from "@/components/tais-band";
import { TripCard } from "@/components/trip-card";
import { searchDepartures } from "@/lib/api";

export const metadata: Metadata = { title: "Search" };

type SP = Record<string, string | string[] | undefined>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

const OPERATORS = [
  { id: "babadok-id", name: "Babadok Express" },
  { id: "babadok-tl", name: "Babadok Express Timor" },
] as const;

export default async function SearchPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: Promise<SP> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const sp = await searchParams;

  const today = localDateKey(new Date(), "WITA");
  const from = (one(sp.from) ?? "KPG").toUpperCase();
  const to = (one(sp.to) ?? "DIL").toUpperCase();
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
      <div className="tais-backdrop text-white">
        <div className="mx-auto max-w-7xl px-4 py-10 sm:px-6">
          <p className="font-display text-sm font-bold uppercase tracking-[0.22em] text-gold-300">{t("brand.tagline")}</p>
          <h1 className="mt-1 font-display text-4xl font-extrabold uppercase sm:text-5xl">{t("nav.routes")}</h1>
        </div>
        <TaisBand />
      </div>

      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 lg:grid-cols-[320px_1fr]">
        <aside aria-label={t("search.filters")} className="lg:sticky lg:top-28 lg:self-start">
          <SearchForm
            locale={locale}
            variant="side"
            minDate={today}
            operators={OPERATORS}
            defaults={{ from, to, date, returnDate, pax, cls, operator }}
          />
          <p className="mt-3 text-center text-xs text-ink-500">{STOPS.length} stops · WITA UTC+8 / TLT UTC+9</p>
        </aside>

        <div className="space-y-10">
          {legs.map((leg) => {
            const query = new URLSearchParams({ pax: String(pax), from: leg.from, to: leg.to }).toString();
            const list = leg.data?.departures ?? [];
            return (
              <section key={leg.key} aria-labelledby={`leg-${leg.key}`}>
                <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                  <h2 id={`leg-${leg.key}`} className="font-display text-3xl font-extrabold uppercase text-ink-950">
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
    <div role={tone === "error" ? "alert" : "status"} className={`flex items-center gap-4 rounded-2xl border-2 border-dashed p-8 ${tone === "error" ? "border-crimson-500/50 bg-crimson-50 text-crimson-700" : "border-ink-900/15 bg-white text-ink-700"}`}>
      {icon}
      <p className="font-semibold">{text}</p>
    </div>
  );
}
