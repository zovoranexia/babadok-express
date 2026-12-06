import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Armchair,
  BadgeDollarSign,
  ArrowUpRight,
  Baby,
  Banknote,
  BellRing,
  Bus,
  Ban,
  CigaretteOff,
  ClipboardCheck,
  HeartPulse,
  Luggage,
  ScrollText,
  Ticket,
  Users,
  Clapperboard,
  Clock,
  FileText,
  Headset,
  HandHeart,
  Landmark,
  MapPin,
  MessageCircle,
  Mail,
  Plus,
  PlugZap,
  Refrigerator,
  ShieldCheck,
  Snowflake,
  Toilet,
  Utensils,
  Wifi,
} from "lucide-react";
import { LOCALES, LOCALE_LABELS, createT, departureTimeLabel, dualPrice, isLocale, localDateKey, type Locale, type TranslationKey } from "@babadok/shared";
import { notFound } from "next/navigation";
import { CoachStage } from "@/components/coach-stage";
import { Flag } from "@/components/flags";
import { FacebookIcon, InstagramIcon } from "@/components/social-icons";
import { IntroLoader } from "@/components/intro-loader";
import { Reveal } from "@/components/reveal";
import { ScrollScene } from "@/components/scroll-scene";
import { SearchForm } from "@/components/search-form";
import { buttonVariants } from "@/components/ui/button";
import { EMAIL, FACEBOOK, INSTAGRAM, PHONES, PUBLISHED_FARES, whatsappLink } from "@/lib/contact";
import { getDepartureTimes, getFx } from "@/lib/api";
import { cn } from "@/lib/utils";

// The page embeds "today/tomorrow" and the FX rate, so re-render at most every 10 minutes.
export const revalidate = 600;

/** The four journeys people ask for most; prices are the published fares (a flat share of the full fare for the segments). */
const POPULAR = [
  { from: "DIL", to: "KPG", fromCity: "Dili", toCity: "Kupang", usdCents: 4000, hours: "12–15 h" },
  { from: "KPG", to: "DIL", fromCity: "Kupang", toCity: "Dili", usdCents: 4000, hours: "12–15 h" },
  { from: "DIL", to: "ATB", fromCity: "Dili", toCity: "Atambua", usdCents: 2500, hours: "≈ 7 h" },
  { from: "KPG", to: "ATB", fromCity: "Kupang", toCity: "Atambua", usdCents: 2100, hours: "≈ 5 h" },
] as const;

/** Stops in driving order (Dili → Kupang) with the border post marked. */
const ROUTE_STOPS = [
  { name: "Dili", note: "Timor Plaza" },
  { name: "Mota'ain", note: "border", border: true },
  { name: "Atambua", note: "" },
  { name: "Kefamenanu", note: "" },
  { name: "Soe", note: "" },
  { name: "Kupang", note: "Terminal Bimoku" },
] as const;

const FACILITIES = [
  { key: "facility.wifi", icon: Wifi, tone: "plain" },
  { key: "facility.ac", icon: Snowflake, tone: "plain" },
  { key: "facility.toilet", icon: Toilet, tone: "plain" },
  { key: "facility.charger", icon: PlugZap, tone: "plain" },
  { key: "facility.seats", icon: Armchair, tone: "blue" },
  { key: "facility.movie", icon: Clapperboard, tone: "plain" },
  { key: "facility.freezer", icon: Refrigerator, tone: "plain" },
  { key: "facility.lunch", icon: Utensils, tone: "flame" },
] as const satisfies ReadonlyArray<{ key: TranslationKey; icon: unknown; tone: "plain" | "blue" | "flame" }>;

const TILE_TONE = {
  plain: { box: "bg-white ring-ink-900/5 text-ink-800", icon: "bg-brand-50 text-brand-700 ring-1 ring-brand-100" },
  blue: { box: "bg-gradient-to-br from-brand-600 to-brand-800 text-white ring-brand-700", icon: "bg-white/15 text-white ring-1 ring-white/25" },
  flame: { box: "bg-gradient-to-br from-flame-400 to-flame-500 text-ink-950 ring-flame-500", icon: "bg-white/30 text-ink-950 ring-1 ring-white/40" },
} as const;

const RULES = [
  { k: "r1", icon: Ticket },
  { k: "r2", icon: Clock },
  { k: "r3", icon: ClipboardCheck },
  { k: "r4", icon: Ban },
  { k: "r5", icon: HeartPulse },
  { k: "r6", icon: Luggage },
  { k: "r7", icon: CigaretteOff },
  { k: "r8", icon: Landmark },
  { k: "r9", icon: FileText },
  { k: "r10", icon: BellRing },
] as const;
const FAQ_KEYS = ["1", "2", "3", "4", "5"] as const;

/** Set before first paint: returning visitors (intro already played this session) skip the intro and its delays. */
const INTRO_SEEN = `try{if(sessionStorage.getItem("bb-intro-seen")==="1")document.documentElement.dataset.intro="seen"}catch(e){}`;

const idr = (n: number) => `Rp ${new Intl.NumberFormat("id-ID").format(n)}`;

function SectionHead({ eyebrow, title, sub, center = false, dark = false }: { eyebrow?: string; title: string; sub?: string; center?: boolean; dark?: boolean }) {
  return (
    <Reveal className={cn("max-w-2xl", center && "mx-auto text-center")}>
      {eyebrow ? (
        <p className={cn("mb-3 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em]", dark ? "text-flame-300" : "text-flame-700")}>
          <span aria-hidden className={cn("h-px w-8", dark ? "bg-flame-400" : "bg-flame-600")} />
          {eyebrow}
        </p>
      ) : null}
      <h2 className={cn("font-display text-3xl font-extrabold leading-[1.1] tracking-tight sm:text-4xl", dark ? "text-white" : "text-ink-950")}>{title}</h2>
      {sub ? <p className={cn("mt-4 text-lg leading-relaxed", dark ? "text-brand-100/85" : "text-ink-500")}>{sub}</p> : null}
    </Reveal>
  );
}

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const fx = await getFx();
  const times = await getDepartureTimes();
  const timesLabel = (list: string[]) => list.join(" · ");
  /** "around {time}" in the running text follows the timetable too. */
  const when = { time: departureTimeLabel(times, locale) };

  const today = localDateKey(new Date(), "WITA");
  const tomorrow = localDateKey(new Date(Date.now() + 86_400_000), "WITA");
  const busAlt = `${t("brand.name")}: ${t("brand.tagline")}`;

  const features = [
    { icon: ShieldCheck, title: t("landing.f1Title"), body: t("landing.f1Body") },
    { icon: Armchair, title: t("landing.f2Title"), body: t("landing.f2Body") },
    { icon: BadgeDollarSign, title: t("landing.f3Title"), body: t("landing.f3Body") },
    { icon: Headset, title: t("landing.f4Title"), body: t("landing.f4Body") },
  ];
  const stats = [
    { v: t("landing.stat1V"), l: t("landing.stat1L") },
    { v: t("landing.stat2V", when), l: t("landing.stat2L") },
    { v: t("landing.stat3V"), l: t("landing.stat3L") },
    { v: t("landing.stat4V"), l: t("landing.stat4L") },
  ];
  const steps = [
    { icon: Clock, title: t("landing.s1Title"), body: t("landing.s1Body", when) },
    { icon: MapPin, title: t("landing.s2Title"), body: t("landing.s2Body") },
    { icon: Landmark, title: t("landing.s3Title"), body: t("landing.s3Body") },
    { icon: ShieldCheck, title: t("landing.s4Title"), body: t("landing.s4Body") },
  ];
  const f = PUBLISHED_FARES;
  const wa = whatsappLink(PHONES[0].wa, `${t("brand.name")}: `);

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: INTRO_SEEN }} />
      <IntroLoader label={t("common.loading")} tagline={t("brand.tagline")} />

      {/* ───────────── Hero ───────────── */}
      <ScrollScene as="section" className="night-backdrop relative isolate overflow-hidden text-white">
        {/* The hero stage. The coach decelerates in once, then idles; a glint sweeps its paint every few seconds. */}
        <CoachStage
          alt={busAlt}
          priority
          sizes="(min-width: 1024px) 48vw, 100vw"
          className="-z-10 mx-auto mb-20 mt-4 w-[92%] max-w-[640px] lg:absolute lg:right-[2%] lg:top-[10%] lg:mx-0 lg:mb-0 lg:mt-0 lg:w-[48%] lg:max-w-[760px]"
        >
          <div className="plx absolute -bottom-16 right-[2%] max-lg:right-0" style={{ "--y": "-30px" } as React.CSSProperties}>
            <div className="rise rounded-2xl bg-white/12 px-5 py-3.5 text-white shadow-lift ring-1 ring-white/25 backdrop-blur-xl" style={{ "--rd": "1.1s" } as React.CSSProperties}>
              <p className="flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.2em] text-flame-300">
                <Clock className="h-3.5 w-3.5" aria-hidden />
                {t("trip.departs")}
              </p>
              <p className="mt-1.5 font-display text-[17px] font-extrabold tabular-nums leading-tight">
                Dili {timesLabel(times.TL_TO_ID)} <span className="text-flame-300">TLT</span>
              </p>
              <p className="font-display text-[17px] font-extrabold tabular-nums leading-tight">
                Kupang {timesLabel(times.ID_TO_TL)} <span className="text-brand-200">WITA</span>
              </p>
            </div>
          </div>
          <div className="plx absolute -bottom-12 left-[0%] max-sm:hidden" style={{ "--y": "-20px" } as React.CSSProperties}>
            <div className="rise flex items-center gap-3 rounded-2xl bg-white/12 px-4 py-3 text-white shadow-lift ring-1 ring-white/25 backdrop-blur-xl" style={{ "--rd": "1.3s" } as React.CSSProperties}>
              <span className="flex h-9 w-9 items-center justify-center rounded-full bg-flame-500 text-ink-950"><Wifi className="h-4 w-4" aria-hidden /></span>
              <span className="text-[13px] font-semibold leading-snug">
                {t("facility.wifi")} · {t("facility.ac")}
                <br />
                <span className="text-flame-200">{t("facility.lunch")}</span>
              </span>
            </div>
          </div>
        </CoachStage>

        <div className="relative mx-auto grid max-w-7xl gap-10 px-4 pb-28 pt-12 sm:px-6 lg:grid-cols-[minmax(0,640px)_1fr] lg:pb-36 lg:pt-16">
          <div className="lg:col-start-1">
            <p className="rise mb-6 inline-flex items-center gap-2.5 rounded-full bg-white/10 px-4 py-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-flame-200 ring-1 ring-white/20 backdrop-blur" style={{ "--rd": "0.05s" } as React.CSSProperties}>
              <span className="h-2 w-2 animate-pulse-soft rounded-full bg-flame-400" />
              {t("brand.corridor")}
            </p>
            <h1 className="rise font-display text-[2.6rem] font-extrabold leading-[1.04] tracking-tight sm:text-6xl lg:text-[3.45rem]" style={{ "--rd": "0.15s" } as React.CSSProperties}>
              {t("hero.title1")}
              <br />
              <span className="text-flame-gradient">{t("hero.title2")}</span>
            </h1>
            <p className="rise mt-6 max-w-xl text-lg leading-relaxed text-brand-100/90" style={{ "--rd": "0.3s" } as React.CSSProperties}>{t("hero.sub", when)}</p>
            <p className="rise mt-5 inline-flex items-center gap-3 text-sm font-semibold uppercase tracking-[0.2em] text-flame-300" style={{ "--rd": "0.4s" } as React.CSSProperties}>
              <span aria-hidden className="h-px w-10 bg-flame-400/70" />
              {t("brand.tagline")}
            </p>
            <div className="rise mt-9" style={{ "--rd": "0.5s" } as React.CSSProperties}>
              <SearchForm locale={locale} minDate={today} defaults={{ from: "DIL", to: "KPG", date: tomorrow, pax: 1 }} />
            </div>
          </div>

        </div>
      </ScrollScene>

      {/* ───────────── Key facts ───────────── */}
      <section aria-label={t("landing.whyTitle")} className="relative z-10 mx-auto -mt-14 max-w-6xl px-4 sm:px-6">
        <Reveal>
          <dl className="grid grid-cols-2 divide-ink-900/8 rounded-3xl bg-white p-2 shadow-lift ring-1 ring-ink-900/5 md:grid-cols-4 md:divide-x">
            {stats.map((s) => (
              <div key={s.l} className="px-5 py-6 text-center">
                <dt className="font-display text-3xl font-extrabold tracking-tight text-brand-700 sm:text-4xl">{s.v}</dt>
                <dd className="mt-1.5 text-sm font-medium leading-snug text-ink-500">{s.l}</dd>
              </div>
            ))}
          </dl>
        </Reveal>
      </section>

      {/* ───────────── Why Babadok ───────────── */}
      <section id="why" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-24 sm:px-6">
        <SectionHead center eyebrow={t("brand.name")} title={t("landing.whyTitle")} sub={t("landing.whySub")} />
        {/* a bento: one tall feature on navy, two cards, and a wide one with the four languages */}
        <ul className="mt-14 grid gap-5 sm:grid-cols-2 lg:grid-cols-3 lg:grid-rows-[auto_auto]">
          <Reveal as="li" className="night-backdrop relative isolate flex min-h-[24rem] flex-col overflow-hidden rounded-3xl p-8 text-white shadow-lift sm:col-span-2 lg:col-span-1 lg:row-span-2">
            <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-flame-500 text-ink-950 shadow-glow">
              {(() => {
                const Icon = features[0]!.icon;
                return <Icon className="h-7 w-7" aria-hidden />;
              })()}
            </span>
            <h3 className="mt-6 font-display text-2xl font-extrabold tracking-tight">{features[0]!.title}</h3>
            <p className="mt-3 max-w-sm text-[15px] leading-relaxed text-brand-100/90">{features[0]!.body}</p>
            <Image
              src="/brand/bus-left-clear.webp"
              alt=""
              width={1000}
              height={647}
              sizes="(min-width: 1024px) 520px, 100vw"
              className="pointer-events-none absolute -bottom-6 -right-[38%] -z-10 w-[135%] max-w-none opacity-50 [mask-image:linear-gradient(to_top,#000_40%,transparent_92%)] sm:-right-[22%] sm:w-[85%] lg:-right-[40%] lg:w-[140%]"
            />
          </Reveal>

          {features.slice(1, 3).map(({ icon: Icon, title, body }, i) => (
            <Reveal as="li" index={i + 1} key={title} className="group relative overflow-hidden rounded-3xl bg-white p-7 shadow-card ring-1 ring-ink-900/5 transition duration-300 hover:-translate-y-1 hover:shadow-lift">
              <span aria-hidden className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-gradient-to-r from-flame-500 to-flame-300 transition duration-500 group-hover:scale-x-100" />
              <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-md shadow-brand-700/30 transition group-hover:scale-105">
                <Icon className="h-6 w-6" aria-hidden />
              </span>
              <h3 className="mt-5 font-display text-xl font-bold text-ink-950">{title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-500">{body}</p>
            </Reveal>
          ))}

          <Reveal as="li" index={3} className="group relative overflow-hidden rounded-3xl bg-white p-7 shadow-card ring-1 ring-ink-900/5 sm:col-span-2 lg:col-span-2">
            <span aria-hidden className="absolute inset-x-0 top-0 h-1 origin-left scale-x-0 bg-gradient-to-r from-flame-500 to-flame-300 transition duration-500 group-hover:scale-x-100" />
            <div className="flex flex-col gap-6 sm:flex-row sm:items-center sm:justify-between">
              <div className="max-w-md">
                <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-md shadow-brand-700/30">
                  <Headset className="h-6 w-6" aria-hidden />
                </span>
                <h3 className="mt-5 font-display text-xl font-bold text-ink-950">{features[3]!.title}</h3>
                <p className="mt-2 text-[15px] leading-relaxed text-ink-500">{features[3]!.body}</p>
              </div>
              <ul className="grid grid-cols-2 gap-3 text-nowrap sm:min-w-[21rem]">
                {LOCALES.map((l) => (
                  <li key={l} className="flex items-center gap-2.5 rounded-xl bg-mist-100 px-3 py-2.5 text-sm font-bold text-ink-800 ring-1 ring-ink-900/5">
                    <Flag locale={l} className="h-6 w-6 shrink-0" />
                    {LOCALE_LABELS[l].native}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </ul>
      </section>

      {/* ───────────── Pick your route ───────────── */}
      <section id="routes" className="soft-backdrop scroll-mt-24 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <SectionHead eyebrow={t("nav.routes")} title={t("landing.routesTitle")} sub={t("landing.routesSub")} />
            <p className="rounded-full bg-white px-4 py-2 text-xs font-bold text-ink-700 shadow-sm ring-1 ring-ink-900/5">1 USD = {new Intl.NumberFormat("id-ID").format(fx.idrPerUsd)} IDR</p>
          </div>

          <ul className="mt-12 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
            {POPULAR.map((r, i) => {
              const p = dualPrice(r.usdCents, fx);
              return (
                <Reveal as="li" index={i} key={`${r.from}-${r.to}`}>
                  <Link
                    href={`/${locale}/search?from=${r.from}&to=${r.to}&date=${tomorrow}&pax=1`}
                    className="group relative block overflow-hidden rounded-3xl bg-white shadow-card ring-1 ring-ink-900/5 transition duration-300 hover:-translate-y-1.5 hover:shadow-lift hover:ring-brand-500/40"
                  >
                    <div className="night-backdrop relative isolate h-44 overflow-hidden">
                      <div aria-hidden className="absolute -right-10 top-1/2 h-44 w-44 -translate-y-1/2 rounded-full bg-flame-400/30 blur-2xl transition duration-500 group-hover:bg-flame-400/50" />
                      <div className="relative z-10 flex h-full flex-col justify-between p-5 text-white">
                        <span className="text-[11px] font-bold tracking-[0.28em] text-brand-200">
                          {r.from} <span className="text-flame-400">→</span> {r.to}
                        </span>
                        <p className="font-display text-[26px] font-extrabold leading-[1.02] tracking-tight">
                          {r.fromCity}
                          <br />
                          <span className="text-flame-300">{r.toCity}</span>
                        </p>
                      </div>
                      <span className="absolute left-5 top-4 z-10 hidden" />
                      <span className="absolute right-4 top-4 z-10 rounded-full bg-white/12 px-2.5 py-1 text-[11px] font-bold text-white ring-1 ring-white/20 backdrop-blur">{r.hours}</span>
                      <Image
                        src="/brand/bus-left-clear.webp"
                        alt=""
                        width={1000}
                        height={647}
                        sizes="(min-width: 1024px) 200px, 55vw"
                        className="pointer-events-none absolute -bottom-3 -right-5 z-10 w-[62%] max-w-none transition duration-500 group-hover:-translate-x-2 group-hover:scale-[1.04]"
                      />
                    </div>
                    <div className="flex items-end justify-between p-5">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">{t("landing.from")}</p>
                        <p className="font-display text-3xl font-extrabold leading-none text-brand-700">{p.usdLabel}</p>
                        <p className="mt-1 text-sm font-semibold text-ink-500">{p.idrLabel}</p>
                      </div>
                      <span className="flex items-center gap-1 text-sm font-bold text-ink-700 group-hover:text-brand-700">
                        <span className="lg:max-[1535px]:sr-only">{t("landing.viewDepartures")}</span>
                        <ArrowRight className="h-4 w-4 transition group-hover:translate-x-1" />
                      </span>
                    </div>
                  </Link>
                </Reveal>
              );
            })}
          </ul>
        </div>
      </section>

      {/* ───────────── The route: the bus drives it as you scroll ───────────── */}
      <section id="route" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-24 sm:px-6">
        <ScrollScene range={[0.08, 0.4]} className="night-backdrop relative isolate overflow-hidden rounded-[2rem] text-white shadow-lift">
          <div aria-hidden className="plx pointer-events-none absolute -right-24 -top-32 -z-10 h-96 w-96 rounded-full bg-flame-500/20 blur-3xl" style={{ "--so": "var(--sp)", "--y": "90px" } as React.CSSProperties} />
          <div className="relative px-6 py-14 sm:px-12">
            <SectionHead dark eyebrow={t("brand.corridor")} title={t("landing.routeTitle")} sub={t("landing.routeSub")} />

            {/* route line with the travelling bus */}
            <div aria-hidden className="relative mt-12 hidden h-32 md:block">
              <div className="absolute inset-x-0 top-[4.4rem] h-[3px] rounded-full bg-white/15" />
              <div className="absolute left-0 top-[4.4rem] h-[3px] rounded-full bg-gradient-to-r from-flame-500 to-flame-300" style={{ width: "calc(var(--k, 0.5) * 100%)" }} />
              {ROUTE_STOPS.map((s, n) => (
                <span key={s.name} className="absolute top-[4.4rem] flex -translate-x-1/2 -translate-y-[7px] flex-col items-center" style={{ left: `${(n / (ROUTE_STOPS.length - 1)) * 100}%` }}>
                  <span className={cn("h-4 w-4 ring-4 ring-brand-900", "border" in s ? "rotate-45 rounded-[3px] bg-flame-400" : "rounded-full bg-white")} />
                  <span className={cn("mt-3 whitespace-nowrap text-xs font-bold uppercase tracking-wider", "border" in s ? "text-flame-300" : "text-brand-100")}>{s.name}</span>
                  {s.note ? <span className="mt-0.5 whitespace-nowrap text-[11px] text-brand-200/70">{s.note}</span> : null}
                </span>
              ))}
              <Image src="/brand/bus-right-clear.webp" alt="" width={1000} height={647} sizes="120px" className="route-bus absolute top-[1.1rem] w-[7rem] drop-shadow-[0_10px_14px_rgba(0,0,0,0.4)]" />
            </div>

            <ol className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
              {steps.map((s, i) => (
                <Reveal as="li" index={i} key={s.title} className="rounded-2xl bg-white/7 p-5 ring-1 ring-white/12 backdrop-blur-sm">
                  <span className="flex h-11 w-11 items-center justify-center rounded-full bg-flame-500 text-ink-950 shadow-glow">
                    <s.icon className="h-5 w-5" aria-hidden />
                  </span>
                  <p className="mt-4 font-display text-lg font-bold">
                    <span className="mr-2 text-flame-300">{i + 1}.</span>
                    {s.title}
                  </p>
                  <p className="mt-1.5 text-[15px] leading-relaxed text-brand-100/85">{s.body}</p>
                </Reveal>
              ))}
            </ol>

            <Reveal className="mt-8 grid gap-3 text-sm sm:grid-cols-2">
              <p className="flex items-center gap-3 rounded-xl bg-white/6 p-4 ring-1 ring-white/10">
                <Clock className="h-5 w-5 shrink-0 text-flame-300" aria-hidden />
                {t("landing.clockNote")}
              </p>
              <p className="flex items-center gap-3 rounded-xl bg-white/6 p-4 ring-1 ring-white/10">
                <ShieldCheck className="h-5 w-5 shrink-0 text-flame-300" aria-hidden />
                {t("landing.passportNote")}
              </p>
            </Reveal>
          </div>
        </ScrollScene>
      </section>

      {/* ───────────── On board ───────────── */}
      <section id="onboard" className="mx-auto max-w-7xl scroll-mt-24 px-4 pb-24 sm:px-6">
        <div className="grid items-center gap-10 lg:grid-cols-[1.05fr_1fr] lg:gap-14">
          {/* the coach on a navy stage, with the seat plan beside it */}
          <ScrollScene range={[0.1, 0.5]} className="night-backdrop relative isolate overflow-hidden rounded-[2rem] px-6 pb-24 pt-12 shadow-lift sm:px-10">
            <CoachStage motion="arrive" alt={busAlt} sizes="(min-width: 1024px) 560px, 92vw" className="mx-auto w-full max-w-[600px]">
              <div className="absolute -bottom-[3.75rem] left-0">
                <div className="flex items-center gap-4 rounded-2xl bg-white/12 px-4 py-3 text-white shadow-lift ring-1 ring-white/25 backdrop-blur-xl">
                  <div aria-hidden className="flex flex-col gap-[3px]">
                    {Array.from({ length: 7 }, (_, r) => (
                      <div key={r} className="flex gap-[3px]">
                        {[0, 1, 2, 3, 4].map((c) => (
                          <span key={c} className={cn("h-[7px] w-[7px] rounded-[2px]", c === 2 ? "bg-transparent" : "bg-white/80")} />
                        ))}
                      </div>
                    ))}
                    <div className="mt-[3px] flex gap-[3px]">
                      {[0, 1, 2, 3, 4].map((c) => (
                        <span key={c} className="h-[7px] w-[7px] rounded-[2px] bg-flame-300" />
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="font-display text-3xl font-extrabold leading-none">{t("landing.stat1V")}</p>
                    <p className="mt-1 text-[12px] font-medium leading-snug text-brand-100/90">
                      {t("landing.stat1L")}
                      <br />2 + 2 · {t("seat.rear").toLowerCase()}
                    </p>
                  </div>
                </div>
              </div>
            </CoachStage>
          </ScrollScene>

          <div>
            <SectionHead eyebrow={t("nav.services")} title={t("facility.title")} sub={t("facility.sub")} />
            <ul className="mt-9 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4">
              {FACILITIES.map(({ key, icon: Icon, tone }, i) => (
                <Reveal as="li" index={i} key={key} className={cn("group flex flex-col items-center rounded-2xl px-3 py-5 text-center shadow-card ring-1 transition duration-300 hover:-translate-y-1 hover:shadow-lift", TILE_TONE[tone].box)}>
                  <span className={cn("flex h-12 w-12 items-center justify-center rounded-full transition duration-300 group-hover:scale-110", TILE_TONE[tone].icon)}>
                    <Icon className="h-6 w-6" aria-hidden />
                  </span>
                  <span className="mt-3 text-sm font-bold leading-tight">{t(key)}</span>
                </Reveal>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ───────────── Crew ───────────── */}
      <section aria-label={t("landing.crewTitle")} className="mx-auto max-w-7xl px-4 pb-24 sm:px-6">
        <Reveal className="grid overflow-hidden rounded-[2rem] bg-white shadow-lift ring-1 ring-ink-900/5 lg:grid-cols-[1.15fr_1fr]">
          <div className="relative min-h-[20rem] overflow-hidden sm:min-h-[26rem] lg:min-h-[30rem]">
            <Image src="/brand/crew.webp" alt={t("landing.crewTitle")} fill sizes="(min-width: 1024px) 700px, 100vw" className="zoom-in-img object-cover object-[38%_30%]" />
            <div aria-hidden className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-brand-950/55 to-transparent" />
            <p className="absolute bottom-5 left-5 inline-flex items-center gap-2 rounded-full bg-white/15 px-4 py-2 text-[11px] font-bold uppercase tracking-[0.2em] text-white ring-1 ring-white/30 backdrop-blur-md">
              <span className="h-2 w-2 rounded-full bg-flame-400" />
              {t("brand.tagline")}
            </p>
          </div>
          <div className="flex flex-col justify-center p-8 sm:p-12">
            <p className="mb-3 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-flame-700">
              <span aria-hidden className="h-px w-8 bg-flame-600" />
              {t("brand.name")}
            </p>
            <h2 className="font-display text-3xl font-extrabold leading-[1.1] tracking-tight text-ink-950 sm:text-4xl">{t("landing.crewTitle")}</h2>
            <p className="mt-4 text-lg leading-relaxed text-ink-500">{t("landing.crewBody")}</p>
            <ul className="mt-8 space-y-4">
              {[
                { icon: HandHeart, text: t("landing.crewP1") },
                { icon: ClipboardCheck, text: t("landing.crewP2") },
                { icon: Armchair, text: t("landing.crewP3") },
              ].map(({ icon: Icon, text }) => (
                <li key={text} className="flex items-center gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-md shadow-brand-700/25">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <span className="font-display text-[17px] font-bold leading-snug text-ink-900">{text}</span>
                </li>
              ))}
            </ul>
          </div>
        </Reveal>
      </section>

      {/* ───────────── Fares ───────────── */}
      <section id="fares" className="soft-backdrop scroll-mt-24 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead center title={t("fares.title")} sub={t("fares.sub")} />

          <div className="mt-14 grid gap-6 lg:grid-cols-[1fr_1.25fr]">
            {/* headline fare */}
            <Reveal className="night-backdrop relative isolate flex min-h-[32rem] flex-col overflow-hidden rounded-3xl p-8 text-white shadow-lift">
              <div aria-hidden className="absolute -right-16 -top-16 -z-10 h-56 w-56 rounded-full bg-flame-400/25 blur-3xl" />
              {/* close-up of the coach, half-transparent so it melts into the blue */}
              <Image
                src="/brand/bus-left-clear.webp"
                alt=""
                width={1000}
                height={647}
                sizes="(min-width: 1024px) 760px, 140vw"
                className="pointer-events-none absolute -bottom-6 -right-[30%] z-0 w-[150%] max-w-none opacity-55 [mask-image:linear-gradient(to_top,#000_45%,transparent_92%)] sm:-right-[22%] sm:w-[125%] lg:-right-[26%] lg:w-[135%]"
              />
              <div className="relative z-10">
                <span className="inline-flex w-fit items-center gap-2 rounded-full bg-flame-500 px-3 py-1 text-xs font-extrabold uppercase tracking-wider text-ink-950">
                  <Utensils className="h-3.5 w-3.5" aria-hidden />
                  {t("facility.lunch")}
                </span>
                <p className="mt-6 text-sm font-bold uppercase tracking-[0.2em] text-brand-200">{t("fares.oneWay")}</p>
                <div className="mt-3 flex flex-wrap items-end gap-x-6 gap-y-3">
                  <div>
                    <p className="font-display text-6xl font-extrabold leading-none tracking-tight">${f.oneWay.usd}</p>
                    <p className="mt-2 text-xs font-bold uppercase tracking-[0.18em] text-flame-200">{t("fares.fromDili")}</p>
                  </div>
                  <div>
                    <p className="font-display text-4xl font-extrabold leading-none tracking-tight text-flame-300">{idr(f.oneWay.idr)}</p>
                    <p className="mt-2 text-xs font-bold uppercase tracking-[0.18em] text-flame-200">{t("fares.fromKupang")}</p>
                  </div>
                </div>
                <p className="mt-4 text-brand-100/85">{t("fares.oneWayNote")}</p>
              </div>
            </Reveal>

            {/* the price list */}
            <Reveal index={1} className="self-center overflow-hidden rounded-3xl bg-white shadow-card ring-1 ring-ink-900/5">
              <table className="w-full text-left">
                <caption className="sr-only">{t("fares.title")}</caption>
                <thead>
                  <tr className="bg-mist-100 text-xs font-bold uppercase tracking-[0.16em] text-ink-500">
                    <th scope="col" className="px-6 py-4" />
                    <th scope="col" className="px-3 py-4 text-right sm:px-4">{t("fares.fromDili")} <span className="hidden sm:inline">· USD</span></th>
                    <th scope="col" className="px-4 py-4 text-right sm:px-6">{t("fares.fromKupang")} <span className="hidden sm:inline">· IDR</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-ink-900/8">
                  {[
                    { label: t("fares.oneWay"), note: t("fares.oneWayNote"), usd: f.oneWay.usd, rp: f.oneWay.idr },
                    { label: t("fares.roundTrip"), note: t("fares.roundTripNote"), usd: f.roundTrip.usd, rp: f.roundTrip.idr },
                    { label: t("fares.group"), note: t("fares.groupNote"), usd: f.groupRoundTrip.usd, rp: f.groupRoundTrip.idr },
                    { label: t("fares.atambua"), note: t("fares.atambuaNote"), usd: f.diliAtambua.usd, rp: f.kupangAtambua.idr },
                  ].map((r) => (
                    <tr key={r.label}>
                      <th scope="row" className="px-4 py-5 align-top font-normal sm:px-6">
                        <span className="block font-display text-base font-bold text-ink-950">{r.label}</span>
                        <span className="mt-0.5 block text-sm text-ink-500">{r.note}</span>
                      </th>
                      <td className="whitespace-nowrap px-3 py-5 text-right align-top font-display text-xl font-extrabold tabular-nums text-brand-700 sm:px-4 sm:text-2xl">${r.usd}</td>
                      <td className="whitespace-nowrap px-4 py-5 text-right align-top font-display text-xl font-extrabold tabular-nums text-ink-800 sm:px-6 sm:text-2xl">{idr(r.rp)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Reveal>
          </div>

          <Reveal className="mx-auto mt-10 flex max-w-3xl flex-col items-center gap-5 text-center">
            <p className="text-[15px] leading-relaxed text-ink-500">{t("fares.note")}</p>
            <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "crimson", size: "lg" }))}>
              <MessageCircle className="h-5 w-5" aria-hidden />
              {t("landing.whatsapp")}
            </a>
          </Reveal>
        </div>
      </section>

      {/* ───────────── Rules & FAQ ───────────── */}
      <section id="faq" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-24 sm:px-6">
        <SectionHead center eyebrow={t("nav.about")} title={t("rules.title")} sub={t("rules.sub")} />

        <div className="mt-14 grid gap-8 lg:grid-cols-[1.25fr_1fr] lg:items-start">
          {/* the ten rules: one tidy panel */}
          <Reveal className="overflow-hidden rounded-3xl bg-white shadow-card ring-1 ring-ink-900/5">
            <div className="night-backdrop flex items-center justify-between px-6 py-4 text-white">
              <p className="flex items-center gap-3 font-display text-lg font-bold">
                <ScrollText className="h-5 w-5 text-flame-300" aria-hidden />
                {t("rules.title")}
              </p>
              <span className="rounded-full bg-white/15 px-3 py-1 text-xs font-bold tracking-wider ring-1 ring-white/20">{RULES.length}</span>
            </div>
            <ol className="divide-y divide-ink-900/8">
              {RULES.map(({ k, icon: Icon }, i) => (
                <li key={k} className="group flex items-start gap-4 px-6 py-4 transition-colors hover:bg-brand-50/70">
                  <span className="mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-brand-50 text-brand-700 ring-1 ring-brand-100 transition duration-300 group-hover:scale-105 group-hover:bg-brand-600 group-hover:text-white">
                    <Icon className="h-5 w-5" aria-hidden />
                  </span>
                  <p className="flex-1 pt-2 text-[15px] leading-relaxed text-ink-700">{t(`rules.${k}` as TranslationKey)}</p>
                  <span aria-hidden className="pt-2.5 font-display text-sm font-extrabold tabular-nums text-ink-300 transition-colors group-hover:text-flame-600">{String(i + 1).padStart(2, "0")}</span>
                </li>
              ))}
            </ol>
          </Reveal>

          <div className="space-y-8 lg:sticky lg:top-28">
            {/* the two special cases */}
            <Reveal index={1} className="night-backdrop relative isolate overflow-hidden rounded-3xl p-7 text-white shadow-lift">
              <div aria-hidden className="absolute -right-12 -top-12 -z-10 h-44 w-44 rounded-full bg-flame-400/25 blur-3xl" />
              <h3 className="font-display text-xl font-bold">{t("rules.specialTitle")}</h3>
              <ul className="mt-5 space-y-4">
                {[
                  { icon: Baby, text: t("rules.sp1") },
                  { icon: Users, text: t("rules.sp2") },
                ].map(({ icon: Icon, text }) => (
                  <li key={text} className="flex items-start gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-flame-500 text-ink-950 shadow-glow">
                      <Icon className="h-5 w-5" aria-hidden />
                    </span>
                    <p className="pt-1.5 text-[15px] leading-relaxed text-brand-100/95">{text}</p>
                  </li>
                ))}
              </ul>
            </Reveal>

            {/* frequently asked */}
            <div>
              <Reveal>
                <p className="mb-2 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-flame-700">
                  <span aria-hidden className="h-px w-8 bg-flame-600" />
                  FAQ
                </p>
                <h3 className="font-display text-2xl font-extrabold tracking-tight text-ink-950">{t("faq.title")}</h3>
              </Reveal>
              <div className="mt-5 space-y-3">
                {FAQ_KEYS.map((n, i) => (
                  <Reveal index={i} key={n}>
                    <details open={n === "1"} className="faq group rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5 transition-shadow open:shadow-lift open:ring-brand-500/30">
                      <summary className="flex cursor-pointer items-center justify-between gap-4 rounded-2xl px-5 py-4 font-display text-[16px] font-bold leading-snug text-ink-950">
                        {t(`faq.q${n}` as TranslationKey)}
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-flame-50 text-flame-700 ring-1 ring-flame-200 transition group-open:bg-flame-500 group-open:text-ink-950">
                          <Plus className="faq-plus h-4 w-4 transition-transform duration-300" aria-hidden />
                        </span>
                      </summary>
                      <p className="px-5 pb-5 text-[15px] leading-relaxed text-ink-500">{t(`faq.a${n}` as TranslationKey, when)}</p>
                    </details>
                  </Reveal>
                ))}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ───────────── Border & visa ───────────── */}
      <section id="border" className="soft-backdrop scroll-mt-24 py-24">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <SectionHead center eyebrow={t("nav.immigration")} title={t("visa.title")} sub={t("visa.sub")} />

          {/* two countries, one gate between them */}
          <div className="mt-14 grid gap-4 lg:grid-cols-[1fr_auto_1fr] lg:items-stretch lg:gap-0">
            {[
              { flag: "id" as const, title: t("visa.idTitle"), body: t("visa.idBody"), fee: "≈ US$35" },
              { flag: "tet" as const, title: t("visa.tlTitle"), body: t("visa.tlBody"), fee: "≈ US$30" },
            ].map((c, i) => (
              <div key={c.flag} className="contents">
                {i === 1 ? (
                  <div aria-hidden className="flex flex-col items-center justify-center py-1 lg:flex-row lg:px-1 lg:py-0">
                    <span className="h-8 w-px border-l-2 border-dashed border-brand-300 lg:h-px lg:w-10 lg:border-l-0 lg:border-t-2" />
                    <span className="animate-pulse-soft flex h-14 w-14 items-center justify-center rounded-full bg-gradient-to-br from-brand-600 to-brand-800 text-white shadow-lift ring-4 ring-white">
                      <Landmark className="h-6 w-6" />
                    </span>
                    <span className="h-8 w-px border-l-2 border-dashed border-brand-300 lg:h-px lg:w-10 lg:border-l-0 lg:border-t-2" />
                  </div>
                ) : null}
                <Reveal index={i} className="group relative flex flex-col overflow-hidden rounded-3xl bg-white p-8 shadow-card ring-1 ring-ink-900/5 transition duration-300 hover:-translate-y-1 hover:shadow-lift">
                  <div aria-hidden className="absolute -right-10 -top-10 h-36 w-36 rounded-full bg-brand-50 transition duration-500 group-hover:scale-125" />
                  <Flag locale={c.flag} className="relative h-14 w-14 shadow-md" />
                  <h3 className="relative mt-6 font-display text-2xl font-extrabold tracking-tight text-ink-950">{c.title}</h3>
                  <p className="relative mt-3 flex-1 text-[15px] leading-relaxed text-ink-500">{c.body}</p>
                  <span className="relative mt-7 inline-flex w-fit items-center gap-2 rounded-full bg-flame-50 px-4 py-2 font-display text-lg font-extrabold text-flame-800 ring-1 ring-flame-200">
                    <Banknote className="h-5 w-5" aria-hidden />
                    {c.fee}
                  </span>
                </Reveal>
              </div>
            ))}
          </div>

          {/* documents */}
          <Reveal className="mt-6 flex flex-col gap-5 rounded-3xl border-l-4 border-flame-500 bg-white p-7 shadow-card ring-1 ring-ink-900/5 sm:flex-row sm:items-center sm:gap-7 sm:p-8">
            <span className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-flame-100 text-flame-700">
              <FileText className="h-7 w-7" aria-hidden />
            </span>
            <div>
              <h3 className="font-display text-xl font-bold text-ink-950">{t("visa.docsTitle")}</h3>
              <p className="mt-1.5 max-w-3xl text-[15px] leading-relaxed text-ink-500">{t("visa.docsBody")}</p>
            </div>
          </Reveal>
        </div>
      </section>

      {/* ───────────── Contact ───────────── */}
      <section id="contact" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-24 sm:px-6">
        <Reveal className="night-backdrop relative isolate overflow-hidden rounded-[2rem] text-white shadow-lift">
          <div aria-hidden className="absolute -right-20 -top-20 -z-10 h-72 w-72 rounded-full bg-flame-500/20 blur-3xl" />
          <div className="grid gap-12 p-8 sm:p-12 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
            <div>
              <p className="mb-3 inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.22em] text-flame-300">
                <span aria-hidden className="h-px w-8 bg-flame-400" />
                {t("nav.contact")}
              </p>
              <h2 className="font-display text-3xl font-extrabold leading-tight tracking-tight sm:text-4xl">{t("contact.title")}</h2>
              <p className="mt-4 max-w-md text-lg leading-relaxed text-brand-100/90">{t("contact.sub")}</p>

              <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "gold", size: "lg" }), "mt-8")}>
                <MessageCircle className="h-5 w-5" aria-hidden />
                {t("landing.whatsapp")}
              </a>

              <p className="mt-10 text-xs font-bold uppercase tracking-[0.2em] text-brand-200">{t("contact.phoneTitle")}</p>
              <ul className="mt-3 grid max-w-md gap-2.5">
                {PHONES.map((p) => (
                  <li key={p.wa}>
                    <a href={whatsappLink(p.wa)} target="_blank" rel="noopener noreferrer" className="group flex items-center gap-3.5 rounded-2xl bg-white/8 px-4 py-3 ring-1 ring-white/15 transition hover:bg-white/14 hover:ring-flame-300/50">
                      <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-flame-300 transition group-hover:bg-flame-500 group-hover:text-ink-950">
                        <MessageCircle className="h-4 w-4" aria-hidden />
                      </span>
                      <span className="flex-1 font-display text-[17px] font-bold tabular-nums">{p.display}</span>
                      <ArrowUpRight className="h-4 w-4 text-brand-200 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" aria-hidden />
                    </a>
                  </li>
                ))}
                <li>
                  <a href={`mailto:${EMAIL}`} className="group flex items-center gap-3.5 rounded-2xl bg-white/8 px-4 py-3 ring-1 ring-white/15 transition hover:bg-white/14 hover:ring-flame-300/50">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-white/12 text-flame-300 transition group-hover:bg-flame-500 group-hover:text-ink-950">
                      <Mail className="h-4 w-4" aria-hidden />
                    </span>
                    <span className="flex-1 break-all text-[15px] font-semibold">{EMAIL}</span>
                    <ArrowUpRight className="h-4 w-4 text-brand-200 transition group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-white" aria-hidden />
                  </a>
                </li>
              </ul>

              <p className="mt-9 text-xs font-bold uppercase tracking-[0.2em] text-brand-200">{t("contact.socialTitle")}</p>
              <ul className="mt-3 flex flex-wrap gap-3">
                <li>
                  <a href={INSTAGRAM.url} target="_blank" rel="noopener noreferrer" aria-label={`Instagram @${INSTAGRAM.handle}`} className="group inline-flex items-center gap-3 rounded-full bg-white/10 py-1.5 pl-1.5 pr-5 text-sm font-bold ring-1 ring-white/20 transition hover:bg-white/16 hover:ring-flame-300/60">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-gradient-to-br from-[#feda75] via-[#d62976] to-[#4f5bd5] text-white shadow-md transition group-hover:scale-105">
                      <InstagramIcon className="h-[18px] w-[18px]" />
                    </span>
                    @{INSTAGRAM.handle}
                  </a>
                </li>
                <li>
                  <a href={FACEBOOK.url} target="_blank" rel="noopener noreferrer" aria-label={`Facebook ${FACEBOOK.name}`} className="group inline-flex items-center gap-3 rounded-full bg-white/10 py-1.5 pl-1.5 pr-5 text-sm font-bold ring-1 ring-white/20 transition hover:bg-white/16 hover:ring-flame-300/60">
                    <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#1877f2] text-white shadow-md transition group-hover:scale-105">
                      <FacebookIcon className="h-[19px] w-[19px]" />
                    </span>
                    {FACEBOOK.name}
                  </a>
                </li>
              </ul>
            </div>

            <div className="space-y-5">
              {/* where to board, as a small timeline */}
              <div className="rounded-3xl bg-white/8 p-7 ring-1 ring-white/15 backdrop-blur-sm">
                <p className="font-display text-lg font-bold">{t("contact.pickupTitle")}</p>
                <ol className="relative mt-6 space-y-7 pl-12">
                  <span aria-hidden className="absolute bottom-4 left-[17px] top-4 w-px bg-gradient-to-b from-flame-400 to-white/40" />
                  {[
                    { name: t("contact.pickupDili"), time: timesLabel(times.TL_TO_ID), zone: "TLT", dot: "bg-flame-500 text-ink-950" },
                    { name: t("contact.pickupKupang"), time: timesLabel(times.ID_TO_TL), zone: "WITA", dot: "bg-white text-brand-800" },
                  ].map((st) => (
                    <li key={st.name} className="relative">
                      <span className={cn("absolute -left-12 top-0 flex h-9 w-9 items-center justify-center rounded-full shadow-md ring-4 ring-brand-900", st.dot)}>
                        <Bus className="h-4 w-4" aria-hidden />
                      </span>
                      <p className="font-display text-2xl font-extrabold tabular-nums leading-none">
                        {st.time} <span className="text-sm font-bold tracking-wider text-flame-300">{st.zone}</span>
                      </p>
                      <p className="mt-1.5 text-[15px] text-brand-100/90">{st.name}</p>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="rounded-3xl bg-white/8 p-7 ring-1 ring-white/15 backdrop-blur-sm">
                <p className="flex items-center gap-3 font-display text-lg font-bold">
                  <span className="flex h-9 w-9 items-center justify-center rounded-full bg-flame-500 text-ink-950">
                    <MapPin className="h-4 w-4" aria-hidden />
                  </span>
                  {t("contact.officeTitle")}
                </p>
                <p className="mt-3 text-[15px] leading-relaxed text-brand-100/90">{t("contact.officeBody")}</p>
              </div>
            </div>
          </div>
        </Reveal>
      </section>

      {/* ───────────── Closing call to action ───────────── */}
      <ScrollScene as="section" range={[0.1, 0.5]} className="flush-footer night-backdrop relative isolate overflow-hidden text-white">
        <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-4 py-20 sm:px-6 lg:grid-cols-[minmax(0,1fr)_1.1fr] lg:gap-8 lg:py-28">
          <Reveal>
            <p className="mb-6 inline-flex items-center gap-2.5 rounded-full bg-white/10 px-4 py-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-flame-200 ring-1 ring-white/20 backdrop-blur">
              <span className="h-2 w-2 animate-pulse-soft rounded-full bg-flame-400" />
              {t("brand.corridor")}
            </p>
            <h2 className="font-display text-5xl font-extrabold leading-[1.02] tracking-tight sm:text-6xl lg:text-[4.25rem]">
              <span className="text-flame-gradient">{t("landing.ctaTitle")}</span>
            </h2>
            <p className="mt-5 max-w-md text-lg leading-relaxed text-brand-100/90">{t("landing.ctaBody")}</p>
            <div className="mt-9 flex flex-wrap gap-3">
              <Link href={`/${locale}#book`} className={cn(buttonVariants({ variant: "gold", size: "lg" }), "group")}>
                {t("nav.bookNow")}
                <ArrowRight className="h-5 w-5 transition group-hover:translate-x-1" aria-hidden />
              </Link>
              <a href={wa} target="_blank" rel="noopener noreferrer" className={cn(buttonVariants({ variant: "onDark", size: "lg" }))}>
                <MessageCircle className="h-5 w-5" aria-hidden />
                {t("landing.whatsapp")}
              </a>
            </div>
            <ul className="mt-10 flex flex-wrap gap-x-7 gap-y-3 text-sm font-semibold text-brand-100">
              {[
                { icon: Clock, label: `${t("landing.stat2V", when)} · ${t("landing.stat2L")}` },
                { icon: Armchair, label: `${t("landing.stat1V")} ${t("landing.stat1L")}` },
                { icon: Utensils, label: t("facility.lunch") },
              ].map(({ icon: Icon, label }) => (
                <li key={label} className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/10 text-flame-300 ring-1 ring-white/20">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  {label}
                </li>
              ))}
            </ul>
          </Reveal>

          {/* the coach arrives as this section scrolls into view */}
          <CoachStage motion="arrive" alt="" sizes="(min-width: 1024px) 600px, 92vw" className="mx-auto mb-14 w-[94%] max-w-[680px] lg:mb-0 lg:w-full">
            <div className="absolute -bottom-10 right-[2%]">
              <div className="rounded-2xl bg-white/12 px-5 py-3.5 text-white shadow-lift ring-1 ring-white/25 backdrop-blur-xl">
                <p className="text-[10px] font-bold uppercase tracking-[0.2em] text-flame-300">{t("landing.from")}</p>
                <p className="font-display text-3xl font-extrabold leading-none">{t("landing.stat4V")}</p>
                <p className="mt-1 text-[12px] font-medium text-brand-100/90">{t("landing.stat4L")}</p>
              </div>
            </div>
          </CoachStage>
        </div>
      </ScrollScene>
    </>
  );
}
