import Link from "next/link";
import { Suspense } from "react";
import { ArrowUp, Mail, MapPin, MessageCircle, ShieldCheck } from "lucide-react";
import { createT, type Locale } from "@babadok/shared";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { FacebookIcon, InstagramIcon } from "@/components/social-icons";
import { FlameBand } from "@/components/flame-band";
import { Logo } from "@/components/logo";
import { EMAIL, FACEBOOK, INSTAGRAM, PHONES, whatsappLink } from "@/lib/contact";

/** The corridor in travel order, with the two pickup points called out. */
const STOPS = [
  { name: "Dili", sub: "Timor Plaza" },
  { name: "Atambua", sub: null },
  { name: "Mota'ain", sub: null },
  { name: "Kefamenanu · Soe", sub: null },
  { name: "Kupang", sub: "Terminal Bimoku" },
] as const;

export function SiteFooter({ locale }: { locale: Locale }) {
  const t = createT(locale);
  const links = [
    { href: `/${locale}#route`, label: t("nav.routes") },
    { href: `/${locale}#onboard`, label: t("nav.services") },
    { href: `/${locale}#fares`, label: t("nav.fares") },
    { href: `/${locale}#border`, label: t("nav.immigration") },
    { href: `/${locale}#faq`, label: t("nav.about") },
    { href: `/${locale}/account`, label: t("nav.signIn") },
  ];
  const heading = "text-xs font-bold uppercase tracking-[0.2em] text-flame-300";

  return (
    <footer className="night-backdrop relative isolate mt-24 overflow-hidden text-brand-100">
      <FlameBand />
      <div aria-hidden className="pointer-events-none absolute -right-32 top-10 -z-10 h-96 w-96 rounded-full bg-flame-500/10 blur-3xl" />

      <div className="relative mx-auto max-w-7xl px-4 pt-16 sm:px-6">
        <div className="grid gap-12 md:grid-cols-2 lg:grid-cols-[1.3fr_0.7fr_1fr_1.1fr] lg:gap-10">
          {/* brand */}
          <div>
            <Logo variant="dark" className="w-64" />
            <p className="mt-6 max-w-xs text-[15px] leading-relaxed text-brand-100/80">{t("landing.footerTagline")}</p>
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-white/8 px-3 py-1.5 text-[11px] font-bold uppercase tracking-[0.18em] text-flame-200 ring-1 ring-white/15">{t("brand.corridor")}</p>
            <div className="mt-6">
              <Suspense fallback={null}>
                <LocaleSwitcher locale={locale} className="w-fit bg-white/10" />
              </Suspense>
            </div>
          </div>

          {/* explore */}
          <nav aria-label={t("landing.footerMenu")}>
            <h2 className={heading}>{t("landing.footerMenu")}</h2>
            <ul className="mt-5 space-y-0.5">
              {links.map((l) => (
                <li key={`${l.href}-${l.label}`}>
                  <Link href={l.href} className="group inline-flex items-center gap-2 rounded-md py-1.5 text-[15px] font-medium text-brand-100/85 transition hover:text-white">
                    <span aria-hidden className="h-px w-3 bg-flame-400/70 transition-all group-hover:w-5 group-hover:bg-flame-300" />
                    {l.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>

          {/* the route, as a small vertical timeline */}
          <div>
            <h2 className={heading}>{t("landing.footerStops")}</h2>
            <ol className="relative mt-5 space-y-4 pl-7">
              <span aria-hidden className="absolute bottom-2 left-[6px] top-2 w-px bg-gradient-to-b from-flame-400 via-white/25 to-flame-400" />
              {STOPS.map((s) => (
                <li key={s.name} className="relative">
                  <span aria-hidden className="absolute -left-7 top-[5px] h-3 w-3 rounded-full bg-flame-400 ring-4 ring-brand-900" />
                  <p className="font-display text-base font-bold leading-none text-white">{s.name}</p>
                  {s.sub ? <p className="mt-1 text-sm text-brand-200/80">{s.sub}</p> : null}
                </li>
              ))}
            </ol>
          </div>

          {/* contact */}
          <div>
            <h2 className={heading}>{t("landing.footerContact")}</h2>
            <ul className="mt-5 space-y-3 text-[15px]">
              {PHONES.map((p) => (
                <li key={p.wa}>
                  <a href={whatsappLink(p.wa)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-3 font-semibold text-white transition hover:text-flame-300">
                    <MessageCircle className="h-4 w-4 text-flame-400" aria-hidden />
                    {p.display}
                  </a>
                </li>
              ))}
              <li>
                <a href={`mailto:${EMAIL}`} className="inline-flex items-center gap-3 break-all text-brand-100/90 transition hover:text-white">
                  <Mail className="h-4 w-4 shrink-0 text-flame-400" aria-hidden />
                  {EMAIL}
                </a>
              </li>
              <li className="flex items-start gap-3 text-brand-100/80">
                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-flame-400" aria-hidden />
                <span>{t("contact.pickupDili")} · {t("contact.pickupKupang")}</span>
              </li>
            </ul>
            <p className="mt-5 flex gap-3 rounded-xl bg-white/6 p-4 text-sm leading-relaxed text-brand-100/85 ring-1 ring-white/10">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-flame-400" aria-hidden />
              {t("passenger.privacy")}
            </p>
          </div>
        </div>

        <div className="relative mt-14 flex flex-col items-start justify-between gap-4 border-t border-white/10 py-6 text-sm text-brand-200/80 sm:flex-row sm:items-center">
          <p>
            © {new Date().getUTCFullYear()} Babadok Express. {t("landing.rights")}
          </p>
          <p className="flex items-center gap-2.5">
            <a href={INSTAGRAM.url} target="_blank" rel="noopener noreferrer" aria-label={`Instagram @${INSTAGRAM.handle}`} title="Instagram" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/15 transition hover:-translate-y-0.5 hover:bg-gradient-to-br hover:from-[#feda75] hover:via-[#d62976] hover:to-[#4f5bd5]">
              <InstagramIcon className="h-5 w-5" />
            </a>
            <a href={FACEBOOK.url} target="_blank" rel="noopener noreferrer" aria-label={`Facebook ${FACEBOOK.name}`} title="Facebook" className="flex h-10 w-10 items-center justify-center rounded-full bg-white/10 text-white ring-1 ring-white/15 transition hover:-translate-y-0.5 hover:bg-[#1877f2]">
              <FacebookIcon className="h-[21px] w-[21px]" />
            </a>
          </p>
          <a href="#" className="inline-flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 font-semibold text-white ring-1 ring-white/15 transition hover:bg-flame-500 hover:text-ink-950">
            <ArrowUp className="h-4 w-4" aria-hidden />
            {t("landing.footerTop")}
          </a>
        </div>
      </div>
    </footer>
  );
}
