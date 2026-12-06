import { LOCALES, LOCALE_LABELS, createT, isLocale, negotiateLocale, type Locale, type T } from "@babadok/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { AuthError, NetworkError, api, getSession } from "../lib/api";
import { kv, outbox, wipeAll } from "../lib/db";
import { flushOutbox, type FlushResult } from "../lib/sync-core";
import type { Session } from "../lib/types";

interface AppCtx {
  t: T;
  locale: Locale;
  setLocale: (l: Locale) => void;
  online: boolean;
  session: Session | null;
  authExpired: boolean;
  pending: number;
  lastSync?: string;
  syncing: boolean;
  /** Call after queuing something so the counter and the auto-sync react immediately. */
  bump: () => void;
  flush: () => Promise<FlushResult>;
  login: (email: string, password: string) => Promise<void>;
  /** Signs out. If events are still unsent, asks first (they would be lost). Returns false if cancelled. */
  logout: () => Promise<boolean>;
  tick: number;
}

const Ctx = createContext<AppCtx | null>(null);
export const useApp = () => {
  const c = useContext(Ctx);
  if (!c) throw new Error("outside provider");
  return c;
};

export function AppProvider({ children, ready }: { children: ReactNode; ready: boolean }) {
  const [locale, setLocaleState] = useState<Locale>(() => {
    const saved = localStorage.getItem("bb_locale");
    return isLocale(saved) ? saved : negotiateLocale(navigator.language);
  });
  const [online, setOnline] = useState(navigator.onLine);
  const [session, setSession] = useState<Session | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const [pending, setPending] = useState(0);
  const [lastSync, setLastSync] = useState<string>();
  const [syncing, setSyncing] = useState(false);
  const [tick, setTick] = useState(0);
  const busy = useRef(false);

  const t = useMemo(() => createT(locale), [locale]);
  const setLocale = (l: Locale) => {
    localStorage.setItem("bb_locale", l);
    document.documentElement.lang = l;
    setLocaleState(l);
  };
  useEffect(() => void (document.documentElement.lang = locale), [locale]);

  // connectivity
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  // session
  useEffect(() => void getSession().then((s) => setSession(s ?? null)), []);

  const refreshCounters = useCallback(async () => {
    setPending(await outbox.count());
    setLastSync(await kv.get<string>("lastSync"));
  }, []);
  useEffect(() => {
    void refreshCounters();
    const id = setInterval(() => void refreshCounters(), 1500);
    return () => clearInterval(id);
  }, [refreshCounters]);

  const flush = useCallback(async (): Promise<FlushResult> => {
    if (busy.current) return { status: "busy", sent: 0, applied: 0, discarded: 0, remaining: await outbox.count() };
    busy.current = true;
    setSyncing(true);
    try {
      const r = await flushOutbox();
      if (r.status === "auth") setAuthExpired(true);
      if (r.status === "ok" || r.status === "empty") setAuthExpired(false);
      if (r.status !== "offline") setTick((x) => x + 1); // new snapshots may have arrived
      return r;
    } finally {
      busy.current = false;
      setSyncing(false);
      void refreshCounters();
    }
  }, [refreshCounters]);

  const bump = useCallback(() => {
    void refreshCounters();
    setTick((x) => x + 1);
  }, [refreshCounters]);

  // auto-sync: when something is waiting and we can reach the server — right away, on reconnect, on return to the app, and on a timer
  useEffect(() => {
    if (!session || authExpired || !online || pending === 0) return;
    const id = setTimeout(() => void flush(), 700);
    return () => clearTimeout(id);
  }, [session, authExpired, online, pending, flush]);
  useEffect(() => {
    if (!session || authExpired) return;
    const kick = () => void flush();
    const vis = () => document.visibilityState === "visible" && kick();
    window.addEventListener("online", kick);
    document.addEventListener("visibilitychange", vis);
    const id = setInterval(() => navigator.onLine && kick(), 20_000);
    return () => {
      window.removeEventListener("online", kick);
      document.removeEventListener("visibilitychange", vis);
      clearInterval(id);
    };
  }, [session, authExpired, flush]);

  const login = useCallback(async (email: string, password: string) => {
    const s = await api.login(email.trim(), password);
    await kv.set("session", { token: s.token, staff: s.staff, expiresAt: s.expiresAt } satisfies Session);
    setSession({ token: s.token, staff: s.staff, expiresAt: s.expiresAt });
    setAuthExpired(false);
  }, []);

  const logout = useCallback(async () => {
    if (online && (await outbox.count()) > 0) await flush();
    const left = await outbox.count();
    if (left > 0 && !window.confirm(t("conductor.pending", { count: left }) + " — " + t("conductor.signOut") + "?")) return false;
    await wipeAll();
    setSession(null);
    setAuthExpired(false);
    setPending(0);
    return true;
  }, [online, flush, t]);

  if (!ready) return null;
  return (
    <Ctx.Provider value={{ t, locale, setLocale, online, session, authExpired, pending, lastSync, syncing, bump, flush, login, logout, tick }}>{children}</Ctx.Provider>
  );
}

export { LOCALES, LOCALE_LABELS, AuthError, NetworkError };
