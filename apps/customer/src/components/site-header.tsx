import Image from "next/image";
import Link from "next/link";
import { Menu } from "lucide-react";
import { createT, type Locale } from "@babadok/shared";
import { buttonVariants } from "@/components/ui/button";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { TaisBand } from "@/components/tais-band";
import { cn } from "@/lib/utils";
import { Suspense } from "react";

export function SiteHeader({ locale }: { locale: Locale }) {
  const t = createT(locale);
  const links = [
    { href: `/${locale}#routes`, label: t("nav.routes") },
    { href: `/${locale}#why`, label: t("nav.services") },
    { href: `/${locale}#routes`, label: t("nav.fares") },
    { href: `/${locale}#about`, label: t("nav.about") },
    { href: `/${locale}#crossing`, label: t("nav.immigration") },
  ];

  return (
    <header className="sticky top-0 z-50 bg-cream-50/90 backdrop-blur-md">
      <div className="mx-auto flex h-[72px] max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href={`/${locale}`} className="flex shrink-0 items-center gap-3" aria-label={`${t("brand.name")} — ${t("brand.tagline")}`}>
          <Image src="/brand/logo.webp" alt="" width={56} height={57} priority className="h-14 w-auto drop-shadow-sm" />
          <span className="hidden leading-none sm:block">
            <span className="block font-display text-[22px] font-extrabold uppercase italic tracking-tight text-crimson-600">Babadok</span>
            <span className="block font-display text-sm font-bold uppercase italic tracking-[0.2em] text-gold-600">Express</span>
          </span>
        </Link>

        <nav aria-label="Primary" className="ml-6 hidden items-center gap-1 xl:flex">
          {links.map((l) => (
            <Link key={l.label} href={l.href} className="rounded-lg px-3 py-2 text-[15px] font-semibold text-ink-800 transition-colors hover:bg-crimson-600/10 hover:text-crimson-700">
              {l.label}
            </Link>
          ))}
        </nav>

        <div className="ml-auto flex items-center gap-2 sm:gap-3">
          <Suspense fallback={null}>
            <LocaleSwitcher locale={locale} className="hidden sm:flex" />
          </Suspense>
          <Link href={`/${locale}/account`} className={cn(buttonVariants({ variant: "outline", size: "sm" }), "hidden md:inline-flex")}>
            {t("nav.signIn")}
          </Link>
          <Link href={`/${locale}#book`} className={buttonVariants({ variant: "gold", size: "sm" })}>
            {t("nav.bookNow")}
          </Link>

          {/* Mobile menu — <details> keeps it dependency-free and keyboard accessible */}
          <details className="group relative xl:hidden">
            <summary className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg hover:bg-ink-900/5 [&::-webkit-details-marker]:hidden" aria-label="Menu">
              <Menu className="h-5 w-5" />
            </summary>
            <div className="absolute right-0 top-11 w-64 rounded-2xl bg-white p-3 shadow-card ring-1 ring-ink-900/5">
              {links.map((l) => (
                <Link key={l.label} href={l.href} className="block rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-cream-100">
                  {l.label}
                </Link>
              ))}
              <div className="mt-2 flex justify-center border-t border-ink-900/10 pt-3 sm:hidden">
                <Suspense fallback={null}>
                  <LocaleSwitcher locale={locale} />
                </Suspense>
              </div>
            </div>
          </details>
        </div>
      </div>
      <TaisBand />
    </header>
  );
}
