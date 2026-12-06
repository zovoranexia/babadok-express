import { LOCALES, LOCALE_LABELS, isLocale } from "@babadok/shared";
import { useApp } from "../app/context";
import { localClock } from "../lib/util";
import { cn } from "../lib/util";

/** Always-visible status: can I reach the server, how much is waiting to sync, and a language switch. */
export function Header({ onSignOut }: { onSignOut?: () => void }) {
  const { t, locale, setLocale, online, pending, syncing, lastSync, flush, authExpired } = useApp();
  return (
    <header className="sticky top-0 z-30 bg-ink-950 text-mist-50">
      <div className="flex items-center gap-2 px-3 py-2.5">
        <img src="/icons/icon-192.png" alt="" className="h-9 w-9" />
        <div className="min-w-0 flex-1 leading-tight">
          <p className="truncate text-sm font-extrabold uppercase tracking-wide text-flame-400">{t("conductor.appName")}</p>
          <p className="truncate text-[11px] text-mist-100/70">{t("brand.tagline")}</p>
        </div>
        <select aria-label="Language" value={locale} onChange={(e) => isLocale(e.target.value) && setLocale(e.target.value)} className="rounded-lg bg-ink-800 px-2 py-1.5 text-xs font-bold text-mist-50">
          {LOCALES.map((l) => (
            <option key={l} value={l}>{LOCALE_LABELS[l].short}</option>
          ))}
        </select>
        {onSignOut ? <button onClick={onSignOut} className="rounded-lg bg-ink-800 px-2.5 py-1.5 text-xs font-bold">{t("conductor.signOut")}</button> : null}
      </div>
      <div className="flex items-center gap-2 bg-ink-900 px-3 py-1.5 text-xs font-bold" role="status" aria-live="polite">
        <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1", online ? "bg-emerald-600/25 text-emerald-300" : "bg-flame-500/20 text-flame-300")}>
          <span className={cn("h-2 w-2 rounded-full", online ? "bg-emerald-400" : "bg-flame-400")} aria-hidden />
          {online ? t("conductor.online") : t("conductor.offline")}
        </span>
        <span className={cn("rounded-full px-2.5 py-1", pending > 0 ? "bg-brand-600 text-white" : "text-mist-100/60")}>
          {syncing ? t("conductor.syncing") : pending > 0 ? t("conductor.pending", { count: pending }) : t("conductor.allSynced")}
        </span>
        {lastSync && pending === 0 ? <span className="hidden text-mist-100/50 sm:inline">{t("conductor.lastSync", { time: localClock(lastSync) })}</span> : null}
        <button onClick={() => void flush()} disabled={!online || syncing || authExpired} className="ml-auto rounded-lg bg-flame-500 px-3 py-1.5 text-ink-950 disabled:opacity-40">
          {t("conductor.syncNow")}
        </button>
      </div>
      <div className="flame-strip" aria-hidden />
    </header>
  );
}
