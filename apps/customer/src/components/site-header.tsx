import Link from "next/link";
import { Menu } from "lucide-react";
import { createT, type Locale } from "@babadok/shared";
import { buttonVariants } from "@/components/ui/button";
import { LocaleSwitcher } from "@/components/locale-switcher";
import { FlameBand } from "@/components/flame-band";
import { Logo } from "@/components/logo";
import { cn } from "@/lib/utils";
import { Suspense } from "react";

export function SiteHeader({ locale }: { locale: Locale }) {
  const t = createT(locale);
  const links = [
    { href: `/${locale}#route`, label: t("nav.routes") },
    { href: `/${locale}#onboard`, label: t("nav.services") },
    { href: `/${locale}#fares`, label: t("nav.fares") },
    { href: `/${locale}#border`, label: t("nav.immigration") },
    { href: `/${locale}#faq`, label: t("nav.about") },
    { href: `/${locale}#contact`, label: t("nav.contact") },
  ];

  return (
    <header className="sticky top-0 z-50 bg-white/85 shadow-[0_1px_0_rgb(11_21_48/0.06)] backdrop-blur-xl">
      <div className="mx-auto flex h-[68px] max-w-7xl items-center gap-4 px-4 sm:px-6">
        <Link href={`/${locale}`} className="flex shrink-0 items-center" aria-label={`${t("brand.name")} — ${t("brand.tagline")}`}>
          <Logo variant="color" priority className="w-[148px] sm:w-[172px]" />
        </Link>

        <nav aria-label="Primary" className="ml-4 hidden items-center gap-0.5 xl:flex">
          {links.map((l) => (
            <Link key={l.href} href={l.href} className="rounded-lg px-3 py-2 text-[14.5px] font-semibold text-ink-700 transition-colors hover:bg-brand-600/8 hover:text-brand-700">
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

          {/* Mobile menu: <details> keeps it dependency-free and keyboard accessible */}
          <details className="group relative xl:hidden">
            <summary className="flex h-9 w-9 cursor-pointer list-none items-center justify-center rounded-lg hover:bg-ink-900/5 [&::-webkit-details-marker]:hidden" aria-label="Menu">
              <Menu className="h-5 w-5" />
            </summary>
            <div className="absolute right-0 top-11 w-64 rounded-2xl bg-white p-3 shadow-lift ring-1 ring-ink-900/5">
              {links.map((l) => (
                <Link key={l.href} href={l.href} className="block rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-mist-100">
                  {l.label}
                </Link>
              ))}
              <Link href={`/${locale}/account`} className="block rounded-lg px-3 py-2.5 text-sm font-semibold hover:bg-mist-100 md:hidden">
                {t("nav.signIn")}
              </Link>
              <div className="mt-2 flex justify-center border-t border-ink-900/10 pt-3 sm:hidden">
                <Suspense fallback={null}>
                  <LocaleSwitcher locale={locale} />
                </Suspense>
              </div>
            </div>
          </details>
        </div>
      </div>
      <FlameBand className="!h-[2px]" />
    </header>
  );
}
