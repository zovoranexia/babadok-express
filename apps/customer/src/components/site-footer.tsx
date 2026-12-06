import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { ArrowUp, ShieldCheck } from "lucide-react";
import { createT, type Locale } from "@babadok/shared";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { TaisBand } from "@/components/tais-band";

/** The corridor, in travel order — the same stops the booking flow uses. */
const STOPS = [
  { name: "Kupang", sub: "Terminal Bimoku" },
  { name: "Atambua", sub: null },
  { name: "PLBN Mota'ain", sub: null },
  { name: "Dili", sub: "Terminal Becora" },
] as const;

export function SiteFooter({ locale }: { locale: Locale }) {
  const t = createT(locale);
  const links = [
    { href: `/${locale}#routes`, label: t("nav.routes") },
    { href: `/${locale}#why`, label: t("nav.services") },
    { href: `/${locale}#routes`, label: t("nav.fares") },
    { href: `/${locale}#about`, label: t("nav.about") },
    { href: `/${locale}#crossing`, label: t("nav.immigration") },
    { href: `/${locale}/account`, label: t("nav.signIn") },
  ];
  const payments = [t("payment.qris"), t("payment.virtualAccount"), t("payment.ewallet"), t("payment.card"), t("payment.tlBank")];
  const heading = "font-display text-[17px] font-bold uppercase tracking-[0.14em] text-gold-400";

  return (
    <footer className="relative mt-24 overflow-hidden bg-ink-950 text-cream-100">
      <TaisBand />
      <div aria-hidden className="pointer-events-none absolute -left-32 top-10 h-96 w-96 rounded-full bg-crimson-600/25 blur-3xl" />
      <div aria-hidden className="pointer-events-none absolute -right-24 bottom-0 h-80 w-80 rounded-full bg-gold-500/15 blur-3xl" />

      <div className="relative mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-[1.35fr_0.8fr_1fr_1.15fr] lg:gap-10">
          {/* brand */}
          <div>
            <div className="flex items-center gap-4">
              <Image src="/brand/logo.webp" alt="" width={80} height={82} className="h-20 w-auto drop-shadow-[0_6px_14px_rgba(0,0,0,0.5)]" />
              <div>
                <p className="font-display text-2xl font-extrabold uppercase italic leading-none text-white">Babadok</p>
                <p className="font-display text-sm font-bold uppercase italic tracking-[0.3em] text-gold-400">Express</p>
              </div>
            </div>
            <p className="mt-5 max-w-xs text-[15px] leading-relaxed text-cream-200/80">{t("landing.footerTagline")}</p>
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/5 px-3 py-1.5 text-xs font-bold uppercase tracking-[0.2em] text-gold-300 ring-1 ring-gold-400/30">{t("brand.corridor")}</p>
            <div className="mt-6">
              <Suspense fallback={null}>
                <LocaleSwitcher locale={locale} className="w-fit bg-white/10" />
              </Suspense>
            </div>
          </div>

          {/* explore */}
          <nav aria-label={t("landing.footerMenu")}>
            <h2 className={heading}>{t("landing.footerMenu")}</h2>
            <ul className="mt-5 space-y-1">
              {links.map((l) => (
                <li key={`${l.href}-${l.label}`}>
                  <Link href={l.href} className="group inline-flex items-center gap-2 rounded-md py-1.5 text-[15px] font-medium text-cream-100/85 transition hover:text-gold-300">
                    <span aria-hidden className="h-1.5 w-1.5 rotate-45 bg-gold-500/60 transition group-hover:scale-150 group-hover:bg-gold-400" />
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* the route, as a small vertical timeline */}
          <div>
            <h2 className={heading}>{t("landing.footerStops")}</h2>
            <ol className="relative mt-5 space-y-5 pl-7">
              <span aria-hidden className="absolute bottom-2 left-[7px] top-2 w-px bg-gradient-to-b from-gold-400 via-gold-500/50 to-gold-400" />
              {STOPS.map((s) => (
                <li key={s.name} className="relative">
                  <span aria-hidden className="absolute -left-7 top-1 h-3.5 w-3.5 rotate-45 rounded-[3px] bg-gold-400 ring-4 ring-ink-950" />
                  <p className="font-display text-xl font-bold uppercase leading-none text-white">{s.name}</p>
                  {s.sub ? <p className="mt-1 text-sm text-cream-200/70">{s.sub}</p> : null}
                </li>
              ))}
            </ol>
          </div>

          {/* payment + trust */}
          <div>
            <h2 className={heading}>{t("landing.footerPay")}</h2>
            <ul className="mt-5 flex flex-wrap gap-2">
              {payments.map((p) => (
                <li key={p} className="rounded-lg bg-white/8 px-3 py-1.5 text-[13px] font-semibold text-cream-100 ring-1 ring-white/10">
                  {p}
                </li>
              ))}
            </ul>
            <p className="mt-6 flex gap-3 rounded-xl bg-white/5 p-4 text-sm leading-relaxed text-cream-200/85 ring-1 ring-white/10">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-gold-400" aria-hidden />
              {t("passenger.privacy")}
            </p>
          </div>
        </div>

        {/* oversized outline wordmark: fills the space with brand instead of emptiness */}
        <p
          aria-hidden
          className="pointer-events-none mt-14 select-none text-center font-display text-[clamp(3.5rem,13vw,11rem)] font-extrabold uppercase italic leading-[0.8] tracking-tight text-transparent [-webkit-text-stroke:1.5px_rgb(245_185_33/0.22)]"
        >
          Babadok Express
        </p>

        <div className="relative mt-8 flex flex-col items-start justify-between gap-4 border-t border-white/10 py-6 text-sm text-cream-200/70 sm:flex-row sm:items-center">
          <p>
            © {new Date().getUTCFullYear()} Babadok Express. {t("landing.rights")}
          </p>
          <p className="font-display text-base font-bold uppercase tracking-[0.2em] text-gold-400">{t("brand.tagline")}</p>
          <a href="#" className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 font-semibold text-cream-100 ring-1 ring-white/15 transition hover:bg-gold-500 hover:text-ink-950">
            <ArrowUp className="h-4 w-4" aria-hidden />
            {t("landing.footerTop")}
          </a>
        </div>
      </div>
      <TaisBand />
    </footer>
  );
}
