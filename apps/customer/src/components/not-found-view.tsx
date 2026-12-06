"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { ArrowRight, Search } from "lucide-react";
import { createT, isLocale, type Locale } from "@babadok/shared";
import { Logo } from "@/components/logo";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

/** The 404 page: the language comes from the first segment of the URL, English when there is none. */
export function NotFoundView() {
  const first = (usePathname() ?? "").split("/")[1];
  const locale: Locale = isLocale(first) ? first : "en";
  const t = createT(locale);

  return (
    <div className="night-backdrop relative isolate flex min-h-[78vh] flex-col items-center justify-center overflow-hidden px-4 py-16 text-center text-white">
      <div aria-hidden className="hero-halo absolute left-1/2 top-1/2 -z-10 h-[34rem] w-[34rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgb(255_148_75/0.30),rgb(37_99_214/0.30)_55%,transparent_75%)] blur-xl" />
      <Logo variant="dark" className="w-48 sm:w-56" />
      <p className="mt-10 font-display text-[7rem] font-extrabold leading-none tracking-tighter text-flame-gradient sm:text-[10rem]">404</p>
      <Image src="/brand/bus-left-clear.webp" alt="" width={1000} height={647} className="bus-float pointer-events-none -mt-5 w-64 drop-shadow-[0_18px_22px_rgba(2,10,40,0.5)] sm:-mt-8 sm:w-80" />
      <h1 className="mt-6 font-display text-3xl font-extrabold tracking-tight sm:text-4xl">{t("notFound.title")}</h1>
      <p className="mx-auto mt-3 max-w-md text-lg leading-relaxed text-brand-100/90">{t("notFound.body")}</p>
      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link href={`/${locale}`} className={cn(buttonVariants({ variant: "gold", size: "lg" }), "group")}>
          {t("notFound.home")}
          <ArrowRight className="h-5 w-5 transition group-hover:translate-x-1" aria-hidden />
        </Link>
        <Link href={`/${locale}#book`} className={buttonVariants({ variant: "onDark", size: "lg" })}>
          <Search className="h-5 w-5" aria-hidden />
          {t("notFound.search")}
        </Link>
      </div>
    </div>
  );
}
