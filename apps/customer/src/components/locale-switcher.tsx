"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { LOCALES, LOCALE_LABELS, type Locale } from "@babadok/shared";
import { Flag } from "@/components/flags";
import { cn } from "@/lib/utils";

/** Language picker, one round flag per language. Keeps the visitor on the same page and remembers the choice in a cookie. */
export function LocaleSwitcher({ locale, className }: { locale: Locale; className?: string }) {
  const pathname = usePathname() ?? `/${locale}`;
  const search = useSearchParams()?.toString();
  const rest = pathname.split("/").slice(2).join("/");

  return (
    <nav aria-label="Language" className={cn("flex items-center gap-1 rounded-full bg-ink-900/5 p-1", className)}>
      {LOCALES.map((l) => {
        const active = l === locale;
        return (
          <Link
            key={l}
            href={`/${l}${rest ? `/${rest}` : ""}${search ? `?${search}` : ""}`}
            hrefLang={l}
            lang={l}
            aria-current={active ? "true" : undefined}
            aria-label={LOCALE_LABELS[l].native}
            title={LOCALE_LABELS[l].native}
            onClick={() => {
              document.cookie = `bb_locale=${l}; path=/; max-age=31536000; samesite=lax`;
            }}
            className={cn(
              "flex h-8 w-8 items-center justify-center rounded-full transition duration-200",
              active ? "bg-flame-500 shadow-sm ring-2 ring-flame-500" : "opacity-70 hover:scale-110 hover:opacity-100",
            )}
          >
            <Flag locale={l} />
          </Link>
        );
      })}
    </nav>
  );
}
