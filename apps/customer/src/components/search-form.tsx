"use client";

import { ArrowLeftRight, Calendar, Minus, Plus, Users } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { STOPS, createT, type Locale } from "@babadok/shared";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export interface SearchDefaults {
  from: string;
  to: string;
  date: string;
  returnDate?: string;
  pax: number;
  cls?: string;
  operator?: string;
}

interface Props {
  locale: Locale;
  defaults: SearchDefaults;
  minDate: string;
  variant?: "hero" | "side";
  operators?: ReadonlyArray<{ id: string; name: string }>;
}

const field =
  "h-12 w-full rounded-xl border border-ink-900/10 bg-white px-3 text-[15px] font-medium text-ink-900 shadow-sm outline-none transition focus:border-gold-500 focus:ring-4 focus:ring-gold-400/30";

export function SearchForm({ locale, defaults, minDate, variant = "hero", operators = [] }: Props) {
  const t = createT(locale);
  const router = useRouter();
  const uid = useId();
  const [trip, setTrip] = useState<"one" | "round">(defaults.returnDate ? "round" : "one");
  const [from, setFrom] = useState(defaults.from);
  const [to, setTo] = useState(defaults.to);
  const [date, setDate] = useState(defaults.date);
  const [returnDate, setReturnDate] = useState(defaults.returnDate ?? "");
  const [pax, setPax] = useState(defaults.pax);
  const [cls, setCls] = useState(defaults.cls ?? "");
  const [operator, setOperator] = useState(defaults.operator ?? "");

  const hero = variant === "hero";

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = new URLSearchParams({ from, to, date, pax: String(pax) });
    if (trip === "round" && returnDate) q.set("return", returnDate);
    if (cls) q.set("class", cls);
    if (operator) q.set("operator", operator);
    router.push(`/${locale}/search?${q.toString()}`);
  }

  const stopLabel = (s: (typeof STOPS)[number]) => `${s.city} — ${s.name}`;
  const options = STOPS.map((s) => (
    <option key={s.code} value={s.code}>
      {stopLabel(s)}
    </option>
  ));

  return (
    <form
      id="book"
      onSubmit={submit}
      aria-label={t("search.submit")}
      className={cn(
        "scroll-mt-28",
        hero
          ? "w-full max-w-xl rounded-3xl border border-white/25 bg-white/15 p-4 shadow-2xl backdrop-blur-xl sm:p-5"
          : "w-full rounded-2xl bg-white p-4 shadow-card ring-1 ring-ink-900/5",
      )}
    >
      <div role="radiogroup" aria-label="Trip type" className={cn("mb-3 flex gap-2 text-sm font-bold", hero ? "text-white" : "text-ink-900")}>
        {(["one", "round"] as const).map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={trip === v}
            onClick={() => setTrip(v)}
            className={cn(
              "flex items-center gap-2 rounded-full px-3 py-1.5 transition",
              trip === v ? "bg-gold-500 text-ink-950" : hero ? "bg-white/10 hover:bg-white/20" : "bg-ink-900/5 hover:bg-ink-900/10",
            )}
          >
            <span className={cn("h-2.5 w-2.5 rounded-full border-2", trip === v ? "border-ink-950 bg-ink-950" : "border-current")} />
            {v === "one" ? t("search.oneWay") : t("search.roundTrip")}
          </button>
        ))}
      </div>

      <div className={cn("grid gap-3", hero ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1")}>
        <div className="relative">
          <label htmlFor={`${uid}-from`} className={cn("mb-1 block text-xs font-bold uppercase tracking-wider", hero ? "text-white/90" : "text-ink-500")}>
            {t("search.from")}
          </label>
          <select id={`${uid}-from`} value={from} onChange={(e) => setFrom(e.target.value)} className={field}>
            {options}
          </select>
        </div>
        <div className="relative">
          <label htmlFor={`${uid}-to`} className={cn("mb-1 block text-xs font-bold uppercase tracking-wider", hero ? "text-white/90" : "text-ink-500")}>
            {t("search.to")}
          </label>
          <select id={`${uid}-to`} value={to} onChange={(e) => setTo(e.target.value)} className={field}>
            {options}
          </select>
          <button
            type="button"
            onClick={() => {
              setFrom(to);
              setTo(from);
            }}
            aria-label={t("search.swap")}
            title={t("search.swap")}
            className={cn(
              "absolute -top-1 right-0 flex h-7 w-7 items-center justify-center rounded-full bg-gold-500 text-ink-950 shadow transition hover:rotate-180",
              hero && "sm:-left-[22px] sm:right-auto sm:top-[34px] sm:z-10",
            )}
          >
            <ArrowLeftRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div>
          <label htmlFor={`${uid}-date`} className={cn("mb-1 block text-xs font-bold uppercase tracking-wider", hero ? "text-white/90" : "text-ink-500")}>
            {t("search.date")}
          </label>
          <div className="relative">
            <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" />
            <input id={`${uid}-date`} type="date" required min={minDate} value={date} onChange={(e) => setDate(e.target.value)} className={cn(field, "pl-9")} />
          </div>
        </div>

        {trip === "round" ? (
          <div>
            <label htmlFor={`${uid}-ret`} className={cn("mb-1 block text-xs font-bold uppercase tracking-wider", hero ? "text-white/90" : "text-ink-500")}>
              {t("search.roundTrip")}
            </label>
            <div className="relative">
              <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-500" />
              <input id={`${uid}-ret`} type="date" required min={date || minDate} value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className={cn(field, "pl-9")} />
            </div>
          </div>
        ) : null}

        <div>
          <span className={cn("mb-1 block text-xs font-bold uppercase tracking-wider", hero ? "text-white/90" : "text-ink-500")}>{t("search.passengers")}</span>
          <div className="flex h-12 items-center justify-between rounded-xl border border-ink-900/10 bg-white px-2 text-ink-900 shadow-sm">
            <Users className="ml-1 h-4 w-4 text-ink-500" aria-hidden />
            <button type="button" onClick={() => setPax((p) => Math.max(1, p - 1))} aria-label="−" className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-ink-900/5 disabled:opacity-30" disabled={pax <= 1}>
              <Minus className="h-4 w-4" />
            </button>
            <output aria-live="polite" className="w-6 text-center text-base font-bold">{pax}</output>
            <button type="button" onClick={() => setPax((p) => Math.min(6, p + 1))} aria-label="+" className="flex h-8 w-8 items-center justify-center rounded-lg hover:bg-ink-900/5 disabled:opacity-30" disabled={pax >= 6}>
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        {!hero ? (
          <>
            <div>
              <label htmlFor={`${uid}-cls`} className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{t("search.busClass")}</label>
              <select id={`${uid}-cls`} value={cls} onChange={(e) => setCls(e.target.value)} className={field}>
                <option value="">{t("search.allClasses")}</option>
                <option value="ECONOMY">{t("search.economy")}</option>
                <option value="EXECUTIVE">{t("search.executive")}</option>
              </select>
            </div>
            <div>
              <label htmlFor={`${uid}-op`} className="mb-1 block text-xs font-bold uppercase tracking-wider text-ink-500">{t("search.operator")}</label>
              <select id={`${uid}-op`} value={operator} onChange={(e) => setOperator(e.target.value)} className={field}>
                <option value="">{t("search.allOperators")}</option>
                {operators.map((o) => (
                  <option key={o.id} value={o.id}>{o.name}</option>
                ))}
              </select>
            </div>
          </>
        ) : null}
      </div>

      <Button type="submit" size="lg" className="mt-4 w-full uppercase" disabled={from === to}>
        {t("search.submit")}
      </Button>
    </form>
  );
}
