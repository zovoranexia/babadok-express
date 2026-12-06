import { useState } from "react";
import { useApp } from "../app/context";
import { ApiError, NetworkError } from "../lib/api";

/** Also used as the "your session expired" prompt: the offline queue is kept, signing in again resumes the sync. */
export function Login({ expired }: { expired?: boolean }) {
  const { t, login, online } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    setBusy(true);
    setError(null);
    try {
      await login(String(f.get("email")), String(f.get("password")));
    } catch (err) {
      setError(err instanceof NetworkError ? t("conductor.needOnline") : err instanceof ApiError && err.status === 429 ? t("common.error") : t("conductor.badLogin"));
      setBusy(false);
    }
  }

  return (
    <main className={expired ? "p-4" : "grid min-h-[70dvh] place-items-center p-4"}>
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 rounded-2xl bg-white p-5 shadow-lg ring-1 ring-ink-900/5">
        {!expired ? <img src="/icons/icon-512.png" alt="" className="mx-auto h-28 w-28" /> : null}
        <h1 className="text-center text-2xl font-extrabold uppercase text-ink-950">{t("conductor.signIn")}</h1>
        {expired ? <p role="alert" className="rounded-lg bg-flame-100 p-3 text-sm font-semibold text-flame-700">{t("conductor.sessionExpired")}</p> : null}
        <label className="block text-xs font-bold uppercase tracking-wider text-ink-500">
          {t("conductor.email")}
          <input name="email" type="email" autoComplete="username" required className="mt-1 h-12 w-full rounded-xl border border-ink-300 px-3 text-base text-ink-900" />
        </label>
        <label className="block text-xs font-bold uppercase tracking-wider text-ink-500">
          {t("conductor.password")}
          <input name="password" type="password" autoComplete="current-password" required className="mt-1 h-12 w-full rounded-xl border border-ink-300 px-3 text-base text-ink-900" />
        </label>
        {error ? <p role="alert" className="rounded-lg bg-danger-50 p-3 text-sm font-semibold text-danger-700">{error}</p> : null}
        {!online ? <p className="rounded-lg bg-flame-100 p-3 text-sm font-semibold text-flame-700">{t("conductor.needOnline")}</p> : null}
        <button type="submit" disabled={busy || !online} className="h-12 w-full rounded-xl bg-flame-500 text-base font-extrabold uppercase text-ink-950 disabled:opacity-50">
          {t("conductor.signIn")}
        </button>
      </form>
    </main>
  );
}
