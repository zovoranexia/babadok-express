import Image from "next/image";
import Link from "next/link";
import { ArrowRight, Armchair, BadgeDollarSign, Clock, Headset, ShieldCheck, Landmark } from "lucide-react";
import { createT, dualPrice, isLocale, localDateKey, type Locale } from "@babadok/shared";
import { notFound } from "next/navigation";
import { GlowBus } from "@/components/glow-bus";
import { IntroLoader } from "@/components/intro-loader";
import { Reveal } from "@/components/reveal";
import { ScrollScene } from "@/components/scroll-scene";
import { SearchForm } from "@/components/search-form";
import { TaisBand } from "@/components/tais-band";
import { buttonVariants } from "@/components/ui/button";
import { getFx } from "@/lib/api";
import { cn } from "@/lib/utils";

// The page embeds "today/tomorrow" and the FX rate, so re-render at most every 10 minutes.
export const revalidate = 600;

const POPULAR = [
  { from: "KPG", to: "DIL", fromCity: "Kupang", toCity: "Dili", usdCents: 3500, hours: "14½h" },
  { from: "DIL", to: "KPG", fromCity: "Dili", toCity: "Kupang", usdCents: 3500, hours: "14½h" },
  { from: "KPG", to: "ATB", fromCity: "Kupang", toCity: "Atambua", usdCents: 1500, hours: "7h" },
  { from: "ATB", to: "DIL", fromCity: "Atambua", toCity: "Dili", usdCents: 2200, hours: "7½h" },
] as const;

const STOPS = ["Kupang", "Atambua", "Mota'ain", "Dili"] as const;

/** Set before first paint: returning visitors (intro already played this session) skip the intro and its delays. */
const INTRO_SEEN = `try{if(sessionStorage.getItem("bb-intro-seen")==="1")document.documentElement.dataset.intro="seen"}catch(e){}`;

export default async function Home({ params }: { params: Promise<{ locale: string }> }) {
  const { locale: raw } = await params;
  if (!isLocale(raw)) notFound();
  const locale: Locale = raw;
  const t = createT(locale);
  const fx = await getFx();

  const today = localDateKey(new Date(), "WITA");
  const tomorrow = localDateKey(new Date(Date.now() + 86_400_000), "WITA");
  const busAlt = `${t("brand.name")} — ${t("brand.tagline")}. ${t("brand.corridor")}`;

  const features = [
    { icon: ShieldCheck, title: t("landing.f1Title"), body: t("landing.f1Body") },
    { icon: Armchair, title: t("landing.f2Title"), body: t("landing.f2Body") },
    { icon: BadgeDollarSign, title: t("landing.f3Title"), body: t("landing.f3Body") },
    { icon: Headset, title: t("landing.f4Title"), body: t("landing.f4Body") },
  ];

  const steps = [
    { label: t("landing.stepDepart"), sub: "Kupang · WITA", icon: Clock },
    { label: t("landing.stepImmigrationId"), sub: "Imigrasi · Bea Cukai", icon: Landmark },
    { label: t("landing.stepImmigrationTl"), sub: "Migração · Alfândega", icon: Landmark },
    { label: t("landing.stepArrive"), sub: "Dili · TLT", icon: Clock },
  ];

  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: INTRO_SEEN }} />
      <IntroLoader label={t("common.loading")} brand={t("brand.name")} tagline={t("brand.tagline")} />

      {/* ───────────── Hero: layered parallax ───────────── */}
      <ScrollScene as="section" className="tais-backdrop relative isolate overflow-hidden text-white">
        {/* depth layers, back to front: lattice (slowest) → sun → bus → chips (fastest) */}
        <div aria-hidden className="plx absolute inset-x-0 -top-24 -z-20 h-[130%]" style={{ "--y": "170px" } as React.CSSProperties}>
          <div className="tais-backdrop h-full w-full opacity-80" />
        </div>
        <div aria-hidden className="plx absolute -right-24 top-6 -z-10 hidden h-[560px] w-[560px] rounded-full bg-gold-400/35 blur-3xl lg:block" style={{ "--y": "110px", "--s": 0.25 } as React.CSSProperties} />
        <div aria-hidden className="plx absolute -left-32 bottom-0 -z-10 h-[420px] w-[420px] rounded-full bg-crimson-500/40 blur-3xl" style={{ "--y": "-60px" } as React.CSSProperties} />

        <div className="mx-auto grid max-w-7xl items-center gap-x-6 gap-y-8 px-4 pb-24 pt-10 sm:px-6 lg:grid-cols-[1.02fr_0.98fr] lg:gap-y-6 lg:pb-32 lg:pt-14">
          <div className="plx plx-fade lg:col-start-1 lg:row-start-1" style={{ "--y": "-20px" } as React.CSSProperties}>
            <p className="rise mb-5 inline-flex items-center gap-2 rounded-full bg-black/35 px-4 py-1.5 font-display text-sm font-bold uppercase tracking-[0.22em] text-gold-300 ring-1 ring-gold-400/40 backdrop-blur" style={{ "--rd": "0.05s" } as React.CSSProperties}>
              <span className="h-2 w-2 animate-pulse-soft rounded-full bg-gold-400" />
              {t("brand.corridor")}
            </p>
            <h1 className="rise font-display text-6xl font-extrabold leading-[0.92] tracking-tight drop-shadow-[0_4px_18px_rgba(0,0,0,0.45)] sm:text-7xl lg:text-8xl" style={{ "--rd": "0.15s" } as React.CSSProperties}>
              {t("hero.title1")}
              <br />
              <span className="bg-gradient-to-r from-gold-300 via-gold-400 to-gold-500 bg-clip-text text-transparent">{t("hero.title2")}</span>
            </h1>
            <div className="rise mt-6 flex flex-wrap items-baseline gap-x-4 gap-y-1" style={{ "--rd": "0.3s" } as React.CSSProperties}>
              <span className="font-display text-3xl font-extrabold uppercase tracking-[0.12em] text-white sm:text-4xl">{t("brand.tagline")}</span>
              <span className="text-lg font-medium text-cream-200/90">({t("brand.taglineSub")})</span>
            </div>
            <p className="rise mt-4 max-w-xl text-lg leading-relaxed text-cream-100/90" style={{ "--rd": "0.4s" } as React.CSSProperties}>{t("hero.sub")}</p>
          </div>

          {/*
            Hero stage: one fixed-ratio box (1000 × 700 units) so every layer sits exactly, at any width.
              sun disc   centre (580, 300), Ø 620        bus      full width, wheels on y = 610
              chips      pinned to the stage corners
            Layers drift at different speeds on scroll: sun (far) < badge < bus < chips (near).
          */}
          <div className="relative mx-auto w-full max-w-[640px] pb-12 lg:col-start-2 lg:row-span-2 lg:row-start-1 lg:max-w-none">
            <div className="relative aspect-[1000/700] w-full">
              {/* 1 · the sun: a glowing disc with two orbiting rings */}
              <div className="plx absolute aspect-square" style={{ left: "27%", top: "-1.4%", width: "62%", "--y": "120px", "--s": 0.05 } as React.CSSProperties}>
                <div className="rise relative h-full w-full" style={{ "--rd": "0.1s" } as React.CSSProperties}>
                  <div aria-hidden className="sun h-full w-full rounded-full" />
                  <div aria-hidden className="spin-slow absolute -inset-[6%] rounded-full border border-dashed border-gold-300/45" />
                  <div aria-hidden className="absolute -inset-[13%] rounded-full border border-gold-400/20" />
                </div>
              </div>

              {/* 2 · rotating tagline badge */}
              <div className="plx absolute hidden aspect-square md:block" style={{ right: "0%", top: "0%", width: "13.5%", "--y": "-30px" } as React.CSSProperties}>
                <div className="rise relative h-full w-full" style={{ "--rd": "1.1s" } as React.CSSProperties}>
                  <svg viewBox="0 0 120 120" className="spin-slow h-full w-full" role="img" aria-label={`${t("brand.tagline")} — ${t("brand.taglineSub")}`}>
                    <circle cx="60" cy="60" r="58" className="fill-ink-950/75 stroke-gold-400/50" strokeWidth="0.8" />
                    <path id="bb-badge-path" d="M60 60m-42 0a42 42 0 1 1 84 0a42 42 0 1 1-84 0" fill="none" />
                    <text className="fill-gold-300 font-display uppercase" fontSize="11.5" fontWeight="700">
                      <textPath href="#bb-badge-path" textLength="262" lengthAdjust="spacing">
                        {t("brand.tagline")} · {t("brand.taglineSub")} ·
                      </textPath>
                    </text>
                  </svg>
                  <span aria-hidden className="absolute inset-0 m-auto h-[17%] w-[17%] rotate-45 rounded-[3px] bg-gold-400" />
                </div>
              </div>

              {/* 3 · the bus: drives in from the right, then idles. No ground shadow, no reflection: just the bus and its glow. */}
              <div className="plx absolute inset-x-0" style={{ bottom: "12.9%", "--y": "40px", "--x": "-70px", "--s": 0.06 } as React.CSSProperties}>
                <div className="bus-enter">
                  <div className="bus-float relative isolate">
                    <GlowBus>
                      <Image
                        src="/brand/bus-hero.webp"
                        alt={busAlt}
                        width={1027}
                        height={509}
                        preload
                        sizes="(min-width: 1024px) 700px, 100vw"
                        className="relative h-auto w-full"
                      />
                    </GlowBus>
                  </div>
                </div>
              </div>

              {/* 4 · floating chips (nearest, move the most) */}
              <div className="plx absolute hidden rounded-2xl bg-ink-950/80 px-4 py-3 text-white shadow-card ring-1 ring-gold-400/40 backdrop-blur md:block" style={{ left: "0%", top: "4%", "--y": "-80px" } as React.CSSProperties}>
                <div className="rise" style={{ "--rd": "1.2s" } as React.CSSProperties}>
                  <p className="flex items-center gap-1.5 font-display text-xl font-extrabold uppercase">
                    Kupang <ArrowRight className="h-4 w-4 text-gold-400" aria-hidden /> Dili
                  </p>
                  <p className="text-xs font-bold uppercase tracking-wider text-gold-400">14½h · {t("trip.crossesBorder")}</p>
                </div>
              </div>
              <div className="plx absolute hidden rounded-2xl bg-white/95 px-4 py-3 text-ink-900 shadow-card sm:block" style={{ right: "2%", bottom: "-11%", "--y": "-40px" } as React.CSSProperties}>
                <div className="rise" style={{ "--rd": "1s" } as React.CSSProperties}>
                  <p className="text-[10px] font-bold uppercase tracking-wider text-ink-500">{t("trip.departs")}</p>
                  <p className="font-display text-xl font-extrabold tabular-nums">
                    08:00 <span className="text-crimson-600">WITA</span> <span className="text-ink-300">/</span> 09:00 <span className="text-gold-600">TLT</span>
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="rise lg:col-start-1 lg:row-start-2" style={{ "--rd": "0.55s" } as React.CSSProperties}>
            <SearchForm locale={locale} minDate={today} defaults={{ from: "KPG", to: "DIL", date: tomorrow, pax: 1 }} />
          </div>
        </div>
        <TaisBand className="absolute inset-x-0 bottom-0" />
      </ScrollScene>

      {/* ───────────── Stops ticker ───────────── */}
      <div className="marquee overflow-hidden border-b border-ink-900/10 bg-ink-950 py-3 text-cream-100" aria-label={STOPS.join(" · ")}>
        <div className="marquee-track flex" aria-hidden>
          {[0, 1].map((dup) => (
            <ul key={dup} className="flex shrink-0 items-center">
              {[...STOPS, ...STOPS, ...STOPS].map((s, i) => (
                <li key={`${s}-${i}`} className="flex items-center font-display text-xl font-bold uppercase tracking-[0.2em]">
                  <span className="px-8">{s}</span>
                  <span className="text-gold-400">◆</span>
                </li>
              ))}
            </ul>
          ))}
        </div>
      </div>

      {/* ───────────── Why us ───────────── */}
      <section id="why" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-20 sm:px-6">
        <Reveal className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-4xl font-extrabold uppercase tracking-tight text-ink-950 sm:text-5xl">{t("landing.whyTitle")}</h2>
          <p className="mt-4 text-lg text-ink-500">{t("landing.whySub")}</p>
        </Reveal>
        <ul className="mt-12 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
          {features.map(({ icon: Icon, title, body }, i) => (
            <Reveal as="li" index={i} key={title} className="group rounded-2xl bg-white p-6 shadow-card ring-1 ring-ink-900/5 hover:-translate-y-1 hover:ring-gold-500/60 [transition-property:opacity,transform,box-shadow]">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl bg-crimson-600 text-gold-300 transition group-hover:rotate-[-6deg] group-hover:scale-110">
                <Icon className="h-6 w-6" aria-hidden />
              </span>
              <h3 className="mt-4 font-display text-2xl font-bold text-ink-950">{title}</h3>
              <p className="mt-2 text-[15px] leading-relaxed text-ink-500">{body}</p>
            </Reveal>
          ))}
        </ul>
      </section>

      {/* ───────────── Popular routes ───────────── */}
      <section id="routes" className="tais-soft scroll-mt-24 py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6">
          <Reveal className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="font-display text-4xl font-extrabold uppercase tracking-tight text-ink-950 sm:text-5xl">{t("landing.routesTitle")}</h2>
              <p className="mt-2 text-lg text-ink-500">{t("landing.routesSub")}</p>
            </div>
            <p className="rounded-full bg-white px-4 py-2 text-xs font-bold text-ink-700 shadow-sm ring-1 ring-ink-900/5">1 USD = {new Intl.NumberFormat("id-ID").format(fx.idrPerUsd)} IDR</p>
          </Reveal>

          <ul className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {POPULAR.map((r, i) => {
              const p = dualPrice(r.usdCents, fx);
              return (
                <Reveal as="li" index={i} key={`${r.from}-${r.to}`}>
                  <Link
                    href={`/${locale}/search?from=${r.from}&to=${r.to}&date=${tomorrow}&pax=1`}
                    className="group relative block rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5 transition duration-300 hover:-translate-y-1.5 hover:shadow-glow hover:ring-gold-500/70"
                  >
                    {/* header: deep red, calm lattice, a fine gold line; the bus breaks out of the frame */}
                    <div className="relative h-40 rounded-t-2xl bg-crimson-900">
                      <div aria-hidden className="absolute inset-0 overflow-hidden rounded-t-2xl">
                        <div className="tais-backdrop absolute inset-0 opacity-80" />
                        <div className="absolute inset-0 bg-gradient-to-r from-ink-950/75 via-ink-950/20 to-transparent" />
                        <div className="absolute -right-6 top-1/2 h-44 w-44 -translate-y-1/2 rounded-full bg-gold-400/30 blur-2xl transition duration-500 group-hover:bg-gold-400/55" />
                        <div className="absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-gold-400/70 to-transparent" />
                      </div>
                      <div className="relative z-10 flex h-full flex-col justify-between p-4 text-white">
                        <span className="text-[11px] font-bold tracking-[0.3em] text-gold-300/80">
                          {r.from} <span className="text-gold-500">◆</span> {r.to}
                        </span>
                        <p className="border-l-2 border-gold-500 pl-3 font-display text-[28px] font-extrabold uppercase leading-[0.95]">
                          {r.fromCity}
                          <br />
                          <span className="text-gold-400">{r.toCity}</span>
                        </p>
                      </div>
                      <span className="absolute right-3 top-3 z-10 rounded-full bg-black/30 px-2.5 py-1 text-[11px] font-bold text-cream-100 ring-1 ring-white/15 backdrop-blur">{r.hours}</span>
                      <Image
                        src="/brand/bus-hero.webp"
                        alt=""
                        width={1027}
                        height={509}
                        sizes="(min-width: 1024px) 190px, 55vw"
                        className="pointer-events-none absolute -bottom-4 right-1 z-10 w-[60%] max-w-none transition duration-500 group-hover:-translate-x-2 group-hover:scale-[1.05] group-hover:drop-shadow-[0_0_22px_rgba(245,185,33,0.55)]"
                      />
                    </div>
                    <div className="flex items-end justify-between p-4 pt-6">
                      <div>
                        <p className="text-[11px] font-bold uppercase tracking-wider text-ink-500">{t("landing.from")}</p>
                        <p className="font-display text-3xl font-extrabold leading-none text-crimson-600">{p.usdLabel}</p>
                        <p className="text-sm font-bold text-ink-800">{p.idrLabel}</p>
                      </div>
                      <span className="flex items-center gap-1 text-sm font-bold text-ink-700 group-hover:text-crimson-600">
                        {/* the words only fit on wide screens; the arrow carries the meaning elsewhere */}
                        <span className="max-xl:sr-only min-[640px]:max-lg:not-sr-only">{t("landing.viewDepartures")}</span>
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

      {/* ───────────── Border crossing: the bus drives the route as you scroll ───────────── */}
      <section id="crossing" className="mx-auto max-w-7xl scroll-mt-24 px-4 py-20 sm:px-6">
        <ScrollScene range={[0.25, 0.7]} className="relative overflow-hidden rounded-3xl bg-ink-950 text-cream-50 shadow-card">
          <div aria-hidden id="about" className="absolute -top-24" />
          <div aria-hidden className="plx pointer-events-none absolute -right-24 -top-32 h-96 w-96 rounded-full bg-gold-500/20 blur-3xl" style={{ "--so": "var(--sp)", "--y": "90px" } as React.CSSProperties} />
          <TaisBand />
          <div className="relative px-6 py-12 sm:px-12">
            <Reveal>
              <h2 className="font-display text-4xl font-extrabold uppercase tracking-tight sm:text-5xl">{t("landing.crossingTitle")}</h2>
              <p className="mt-3 max-w-2xl text-lg text-cream-200/80">{t("landing.crossingSub")}</p>
            </Reveal>

            {/* route line with the travelling bus */}
            <div aria-hidden className="relative mt-14 h-20 hidden md:block">
              <div className="absolute inset-x-0 bottom-3 h-1 rounded-full bg-white/10" />
              <div className="absolute bottom-3 left-0 h-1 rounded-full bg-gradient-to-r from-gold-500 to-gold-300" style={{ width: "calc(var(--k, 0.5) * 100%)" }} />
              {[0, 1, 2, 3].map((n) => (
                <span key={n} className="absolute bottom-[7px] h-3.5 w-3.5 rotate-45 rounded-[3px] bg-gold-400 ring-4 ring-ink-950" style={{ left: `calc(${(n / 3) * 100}% - 7px)` }} />
              ))}
              <Image src="/brand/bus-route-v4.webp" alt="" width={254} height={120} sizes="140px" className="route-bus absolute bottom-3.5 w-[8.5rem]" />
            </div>

            <ol className="mt-8 grid gap-6 md:mt-4 md:grid-cols-4">
              {steps.map((s, i) => (
                <Reveal as="li" index={i} key={s.label} className="relative">
                  <span className="relative flex h-12 w-12 items-center justify-center rounded-full bg-gold-500 font-display text-xl font-extrabold text-ink-950 shadow-glow">{i + 1}</span>
                  <p className="mt-4 font-display text-xl font-bold leading-tight">{s.label}</p>
                  <p className="mt-1 text-sm font-semibold uppercase tracking-wider text-gold-400">{s.sub}</p>
                </Reveal>
              ))}
            </ol>

            <Reveal className="mt-10 grid gap-3 text-sm sm:grid-cols-2">
              <p className="flex items-center gap-3 rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
                <Clock className="h-5 w-5 shrink-0 text-gold-400" aria-hidden />
                {t("landing.clockNote")}
              </p>
              <p className="flex items-center gap-3 rounded-xl bg-white/5 p-4 ring-1 ring-white/10">
                <ShieldCheck className="h-5 w-5 shrink-0 text-gold-400" aria-hidden />
                {t("landing.passportNote")}
              </p>
            </Reveal>
          </div>
          <TaisBand />
        </ScrollScene>
      </section>

      {/* ───────────── Closing call to action ───────────── */}
      <ScrollScene as="section" className="flush-footer tais-backdrop relative isolate overflow-hidden text-white">
        <div aria-hidden className="plx absolute -left-20 top-0 -z-10 h-80 w-80 rounded-full bg-gold-400/30 blur-3xl" style={{ "--so": "var(--sp)", "--y": "120px" } as React.CSSProperties} />

        {/* Timor's ridgelines: two layers of mountains that drift at different speeds under the scene */}
        <svg aria-hidden viewBox="0 0 1440 240" preserveAspectRatio="none" className="plx pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-48 w-full sm:h-60" style={{ "--so": "var(--sp)", "--y": "26px" } as React.CSSProperties}>
          <path d="M0 240V150L90 120 180 152 300 84 410 134 520 98 640 158 760 76 880 136 990 104 1110 60 1230 122 1340 90 1440 132V240Z" fill="rgb(74 8 13 / 0.55)" />
        </svg>
        <svg aria-hidden viewBox="0 0 1440 240" preserveAspectRatio="none" className="plx pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-36 w-full sm:h-44" style={{ "--so": "var(--sp)", "--y": "56px" } as React.CSSProperties}>
          <path d="M0 240V170L130 138 250 176 380 122 520 170 650 128 790 182 930 132 1070 176 1200 140 1330 172 1440 150V240Z" fill="rgb(13 7 7 / 0.6)" />
        </svg>

        <div className="relative mx-auto grid max-w-7xl items-center gap-10 px-4 py-20 sm:px-6 lg:grid-cols-2">
          <Reveal>
            <h2 className="font-display text-5xl font-extrabold uppercase leading-[0.95] sm:text-6xl">
              {t("hero.title1")} <span className="text-gold-400">{t("hero.title2")}</span>
            </h2>
            <p className="mt-4 max-w-md text-lg text-cream-100/90">{t("hero.sub")}</p>
            <Link href={`/${locale}#book`} className={cn(buttonVariants({ variant: "gold", size: "lg" }), "mt-8")}>
              {t("nav.bookNow")}
              <ArrowRight className="h-5 w-5" aria-hidden />
            </Link>
          </Reveal>

          {/* the scene behind the bus: sun, rings and a few woven diamonds, so the space around the bus is never empty */}
          <Reveal index={1} className="relative">
            <div className="relative mx-auto aspect-[1000/640] w-full max-w-[640px]">
              <div className="plx absolute aspect-square" style={{ left: "20%", top: "-8%", width: "60%", "--so": "var(--sp)", "--y": "60px", "--s": 0.05 } as React.CSSProperties}>
                <div aria-hidden className="sun h-full w-full rounded-full" />
                <div aria-hidden className="spin-slow absolute -inset-[6%] rounded-full border border-dashed border-gold-300/45" />
                <div aria-hidden className="absolute -inset-[13%] rounded-full border border-gold-400/20" />
              </div>
              {[
                { l: "3%", t: "18%", s: "1.1rem", d: "0s" },
                { l: "92%", t: "10%", s: "0.8rem", d: "1.2s" },
                { l: "88%", t: "62%", s: "1.3rem", d: "2.1s" },
                { l: "10%", t: "76%", s: "0.7rem", d: "0.7s" },
              ].map((d) => (
                <span key={d.l + d.t} aria-hidden className="float-diamond absolute rotate-45 rounded-[3px] bg-gold-400/80" style={{ left: d.l, top: d.t, width: d.s, height: d.s, animationDelay: d.d }} />
              ))}
              <div className="plx absolute inset-x-0" style={{ bottom: "4%", "--so": "var(--sp)", "--x": "-60px", "--s": 0.08 } as React.CSSProperties}>
                <GlowBus>
                  <Image src="/brand/bus-hero.webp" alt="" width={1027} height={509} sizes="(min-width: 1024px) 560px, 90vw" className="h-auto w-full" />
                </GlowBus>
              </div>
            </div>
          </Reveal>
        </div>
      </ScrollScene>
    </>
  );
}
