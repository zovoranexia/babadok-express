"use client";

import { ArrowRight, Bus } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { LOCALE_LABELS, createT, formatDateIn, formatTimeIn, type Locale, type TranslationKey } from "@babadok/shared";
import { buttonVariants } from "@/components/ui/button";
import { api, loadStored, type PublicBooking } from "@/lib/bookings";
import { cn } from "@/lib/utils";

const STATUS_KEY: Record<PublicBooking["status"], TranslationKey> = {
  PENDING_PAYMENT: "ticket.statusPending",
  CONFIRMED: "ticket.statusConfirmed",
  CANCELLED: "ticket.statusCancelled",
  EXPIRED: "ticket.statusExpired",
};

/** "My trips" from this browser's saved booking tokens (no accounts yet). */
export function AccountList({ locale }: { locale: Locale }) {
  const t = createT(locale);
  const intl = LOCALE_LABELS[locale].intl;
  const [items, setItems] = useState<PublicBooking[] | null>(null);

  useEffect(() => {
    const stored = loadStored();
    Promise.all(stored.map((s) => api<PublicBooking>(`/bookings/${s.ref}`, { token: s.token }).catch(() => null))).then((r) => setItems(r.filter((x): x is PublicBooking => !!x)));
  }, []);

  if (!items) return <p className="animate-pulse-soft text-ink-500">{t("common.loading")}</p>;

  return (
    <div className="space-y-5">
      <p className="rounded-xl bg-gold-100 px-4 py-3 text-sm font-semibold text-gold-700">{t("account.notice")}</p>
      {items.length === 0 ? (
        <div className="flex flex-col items-center gap-4 rounded-2xl border-2 border-dashed border-ink-900/15 bg-white p-10 text-center">
          <Bus className="h-10 w-10 text-gold-600" aria-hidden />
          <p className="font-semibold text-ink-700">{t("account.empty")}</p>
          <Link href={`/${locale}#book`} className={buttonVariants({ variant: "gold" })}>{t("nav.bookNow")}</Link>
        </div>
      ) : (
        <ul className="space-y-4">
          {items.map((b) => (
            <li key={b.reference} className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
              <div className="flex flex-wrap items-center justify-between gap-4 p-5">
                <div>
                  <p className="font-display text-2xl font-extrabold uppercase">{b.trip.from.city} <ArrowRight className="mx-1 inline h-4 w-4 text-gold-600" aria-hidden /> {b.trip.to.city}</p>
                  <p className="text-sm font-semibold tabular-nums text-ink-500">{formatDateIn(b.trip.departsAt, b.trip.from.zone, intl)} · {formatTimeIn(b.trip.departsAt, b.trip.from.zone)} {b.trip.from.zone} · {b.reference} · {b.seats.join(", ")}</p>
                </div>
                <div className="flex items-center gap-3">
                  <span className={cn("rounded-full px-3 py-1 text-xs font-extrabold uppercase tracking-wider", b.status === "CONFIRMED" ? "bg-emerald-100 text-emerald-800" : b.status === "PENDING_PAYMENT" ? "bg-gold-100 text-gold-700" : "bg-crimson-50 text-crimson-700")}>{t(STATUS_KEY[b.status])}</span>
                  <Link href={`/${locale}/booking/${b.reference}${b.status === "PENDING_PAYMENT" ? "/pay" : ""}`} className={buttonVariants({ variant: "outline", size: "sm" })}>{t("account.view")}</Link>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
