"use client";

import { ArrowRight, Lock, Radio, Timer, TriangleAlert, X } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { LAYOUTS, createT, dualPrice, formatDuration, formatRate, formatTimeIn, type FxRate, type Locale, type SeatState } from "@babadok/shared";
import { buttonVariants } from "@/components/ui/button";
import { API_URL, type Departure } from "@/lib/api";
import { cn } from "@/lib/utils";

interface Props {
  locale: Locale;
  trip: Departure;
  fx: FxRate;
  pax: number;
}

interface StoredHold {
  token: string;
  expiresAt: number;
}

const fmt = (ms: number) => {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * Live seat map.
 *   • initial state + every change arrive over Server-Sent Events (Redis pub/sub → API → browser)
 *   • selecting a seat asks the API to hold it for 15 min (atomic Lua in Redis); a 409 means someone beat us to it
 *   • the hold token lives in sessionStorage so a refresh doesn't lose your seats
 */
export function SeatMap({ locale, trip, fx, pax }: Props) {
  const t = createT(locale);
  const layout = LAYOUTS[trip.layout];
  const storageKey = `bb_hold_${trip.id}`;

  const [seats, setSeats] = useState<Record<string, SeatState>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [expiresAt, setExpiresAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "info" | "error"; text: string } | null>(null);

  const tokenRef = useRef<string | null>(null);
  const selectedRef = useRef<string[]>([]);
  const selfReleasing = useRef(new Set<string>());
  selectedRef.current = selected;

  const persist = useCallback(
    (token: string | null, exp: number | null) => {
      try {
        if (token && exp) sessionStorage.setItem(storageKey, JSON.stringify({ token, expiresAt: exp } satisfies StoredHold));
        else sessionStorage.removeItem(storageKey);
      } catch {
        /* private mode: holds still work, just not across refresh */
      }
    },
    [storageKey],
  );

  const clearSelection = useCallback(
    (text?: string) => {
      setSelected([]);
      setExpiresAt(null);
      tokenRef.current = null;
      persist(null, null);
      if (text) setMsg({ tone: "error", text });
    },
    [persist],
  );

  // ── restore a previous hold, then subscribe to live updates ──
  useEffect(() => {
    let es: EventSource | null = null;
    let cancelled = false;

    (async () => {
      let stored: StoredHold | null = null;
      try {
        const raw = sessionStorage.getItem(storageKey);
        stored = raw ? (JSON.parse(raw) as StoredHold) : null;
      } catch {
        stored = null;
      }
      if (stored && stored.expiresAt > Date.now()) {
        try {
          const res = await fetch(`${API_URL}/schedules/${trip.id}/seats?token=${encodeURIComponent(stored.token)}`, { cache: "no-store" });
          if (res.ok) {
            const snap = (await res.json()) as { seats: Record<string, SeatState>; mine: string[] };
            if (!cancelled && snap.mine.length > 0) {
              tokenRef.current = stored.token;
              setSeats(snap.seats);
              setSelected(snap.mine);
              setExpiresAt(stored.expiresAt);
            }
          }
        } catch {
          /* fall through to the stream */
        }
      } else if (stored) {
        persist(null, null);
      }
      if (cancelled) return;

      es = new EventSource(`${API_URL}/schedules/${trip.id}/seats/stream`);
      es.onopen = () => setLive(true);
      es.onerror = () => setLive(false); // EventSource retries by itself and we get a fresh snapshot on reconnect
      es.addEventListener("snapshot", (e) => {
        const snap = JSON.parse((e as MessageEvent).data) as { seats: Record<string, SeatState> };
        setSeats(snap.seats);
        setLive(true);
        // anything I believed I held that the server no longer shows as held has expired
        const lost = selectedRef.current.filter((s) => snap.seats[s] !== "HELD");
        if (lost.length > 0) setSelected((cur) => cur.filter((s) => !lost.includes(s)));
      });
      const apply = (state: SeatState) => (e: Event) => {
        const ev = JSON.parse((e as MessageEvent).data) as { seats: string[] };
        setSeats((cur) => ({ ...cur, ...Object.fromEntries(ev.seats.map((s) => [s, state])) }));
        if (state === "AVAILABLE") {
          const lost = ev.seats.filter((s) => selectedRef.current.includes(s) && !selfReleasing.current.has(s));
          if (lost.length > 0) {
            setSelected((cur) => cur.filter((s) => !lost.includes(s)));
            setMsg({ tone: "error", text: t("seat.holdExpired") });
          }
        }
      };
      es.addEventListener("held", apply("HELD"));
      es.addEventListener("released", apply("AVAILABLE"));
      es.addEventListener("sold", apply("SOLD"));
    })();

    return () => {
      cancelled = true;
      es?.close();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trip.id]);

  // ── countdown ──
  useEffect(() => {
    if (!expiresAt) return;
    const id = setInterval(() => {
      const n = Date.now();
      setNow(n);
      if (n >= expiresAt) clearSelection(t("seat.holdExpired"));
    }, 1000);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expiresAt]);

  async function post(path: "hold" | "release", body: unknown) {
    return fetch(`${API_URL}/schedules/${trip.id}/seats/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  }

  async function toggle(seat: string) {
    if (busy) return;
    setMsg(null);

    if (selected.includes(seat)) {
      selfReleasing.current.add(seat);
      const next = selected.filter((s) => s !== seat);
      setSelected(next);
      if (next.length === 0) {
        setExpiresAt(null);
        persist(null, null);
      }
      try {
        if (tokenRef.current) await post("release", { seats: [seat], token: tokenRef.current });
      } finally {
        selfReleasing.current.delete(seat);
      }
      return;
    }

    if (selected.length >= pax) {
      setMsg({ tone: "info", text: t("seat.maxSeats", { count: pax }) });
      return;
    }

    setBusy(true);
    try {
      const next = [...selected, seat];
      // re-hold the whole selection so every seat shares one fresh 15-minute window
      const res = await post("hold", { seats: next, token: tokenRef.current ?? undefined });
      if (res.status === 409) {
        setMsg({ tone: "error", text: t("seat.conflict") });
        const snap = await fetch(`${API_URL}/schedules/${trip.id}/seats`, { cache: "no-store" }).then((r) => r.json() as Promise<{ seats: Record<string, SeatState> }>);
        setSeats(snap.seats);
        return;
      }
      if (!res.ok) throw new Error(String(res.status));
      const body = (await res.json()) as { token: string; expiresAt: string };
      tokenRef.current = body.token;
      const exp = Date.parse(body.expiresAt);
      setSelected(next);
      setExpiresAt(exp);
      setNow(Date.now());
      persist(body.token, exp);
    } catch {
      setMsg({ tone: "error", text: t("common.error") });
    } finally {
      setBusy(false);
    }
  }

  const total = useMemo(() => dualPrice(trip.fareUsdCents * Math.max(selected.length, 1), fx), [trip.fareUsdCents, selected.length, fx]);
  const remaining = expiresAt ? expiresAt - now : 0;
  const ready = selected.length === pax;
  const sortedSelected = [...selected].sort((a, b) => parseInt(a) - parseInt(b) || a.localeCompare(b));

  const gridCols = layout.columns.map((c) => (c === "_" ? "1.25rem" : "2.75rem")).join(" ");
  const rows = Array.from({ length: layout.rows }, (_, i) => i + 1);
  const benchRow = layout.rows + 1;

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_380px]">
      {/* ── bus ── */}
      <section aria-label={t("seat.title")} className="mx-auto w-full max-w-md">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 text-xs font-bold">
          <ul className="flex flex-wrap gap-x-4 gap-y-2" aria-label="Legend">
            <Legend swatch="bg-white border-brand-300" label={t("seat.available")} />
            <Legend swatch="bg-flame-500 border-flame-600" label={t("seat.selected")} />
            <Legend swatch="bg-ink-300/40 border-ink-300 [background-image:repeating-linear-gradient(45deg,transparent_0_4px,rgb(0_0_0/.12)_4px_6px)]" label={t("seat.held")} />
            <Legend swatch="bg-ink-800 border-ink-900" label={t("seat.sold")} />
          </ul>
          <span className={cn("flex items-center gap-1.5 rounded-full px-2.5 py-1", live ? "bg-emerald-100 text-emerald-800" : "bg-flame-100 text-flame-700")} role="status">
            <Radio className={cn("h-3.5 w-3.5", live && "animate-pulse-soft")} aria-hidden />
            {live ? t("seat.live") : t("seat.reconnecting")}
          </span>
        </div>

        <div className="overflow-hidden rounded-[2.75rem] border-[3px] border-brand-900 bg-mist-100 shadow-card">
          <div className="flame-strip" aria-hidden />
          <div className="flex items-center justify-between px-8 pb-3 pt-4 text-xs font-bold uppercase tracking-widest text-ink-500">
            <span>{t("seat.front")}</span>
            <span className="flex h-9 w-9 items-center justify-center rounded-full border-[3px] border-ink-700 text-ink-700" aria-hidden>
              <span className="h-2 w-2 rounded-full bg-ink-700" />
            </span>
          </div>

          <div className="px-6 pb-8">
            <div role="group" aria-label={`${trip.busPlate} — ${trip.layout}`} className="mx-auto grid w-fit gap-x-1.5 gap-y-2.5" style={{ gridTemplateColumns: `1.5rem ${gridCols}` }}>
              {rows.map((r) => (
                <RowCells key={r} row={r} columns={layout.columns} seats={seats} selected={selected} onToggle={toggle} t={t} />
              ))}
            </div>
            {layout.bench ? (
              <div className="mx-auto mt-4 w-fit">
                <p className="mb-1.5 text-center text-[10px] font-bold uppercase tracking-[0.2em] text-ink-300" aria-hidden>
                  {t("seat.rear")}
                </p>
                <div className="grid gap-x-1.5" style={{ gridTemplateColumns: `1.5rem repeat(${layout.bench.length}, 2.4rem)` }}>
                  <span className="flex items-center justify-end pr-1 text-[11px] font-bold tabular-nums text-ink-300" aria-hidden>
                    {benchRow}
                  </span>
                  {layout.bench.map((c) => (
                    <SeatButton key={c} id={`${benchRow}${c}`} seats={seats} selected={selected} onToggle={toggle} t={t} narrow />
                  ))}
                </div>
              </div>
            ) : null}
          </div>
          <div className="flame-strip" aria-hidden />
        </div>
      </section>

      {/* ── summary ── */}
      <aside className="lg:sticky lg:top-28 lg:self-start">
        <div className="overflow-hidden rounded-2xl bg-white shadow-card ring-1 ring-ink-900/5">
          <div className="night-backdrop p-5 text-white">
            <p className="text-xs font-bold uppercase tracking-wider text-flame-300">{trip.operator.name}</p>
            <p className="mt-1 font-display text-2xl font-extrabold leading-tight">
              {trip.from.city} <ArrowRight className="mx-1 inline h-5 w-5 text-flame-400" aria-hidden /> {trip.to.city}
            </p>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-wider text-mist-200/70">{t("trip.departs")}</dt>
                <dd className="font-display text-xl font-bold tabular-nums">{formatTimeIn(trip.departsAt, trip.from.zone)} {trip.from.zone}</dd>
                <dd className="text-xs text-mist-200/80 tabular-nums">{formatTimeIn(trip.departsAt, trip.from.zone === "WITA" ? "TLT" : "WITA")} {trip.from.zone === "WITA" ? "TLT" : "WITA"}</dd>
              </div>
              <div>
                <dt className="text-[11px] font-bold uppercase tracking-wider text-mist-200/70">{t("trip.arrives")}</dt>
                <dd className="font-display text-xl font-bold tabular-nums">{formatTimeIn(trip.arrivesAt, trip.to.zone)} {trip.to.zone}</dd>
                <dd className="text-xs text-mist-200/80 tabular-nums">{formatDuration(trip.durationMinutes)}</dd>
              </div>
            </dl>
          </div>

          <div className="space-y-4 p-5">
            {expiresAt ? (
              <p className={cn("flex items-center gap-2 rounded-xl px-3 py-2.5 text-sm font-bold tabular-nums", remaining < 120_000 ? "bg-danger-50 text-danger-700" : "bg-flame-100 text-flame-700")} role="timer" aria-live="off">
                <Timer className="h-4 w-4 shrink-0" aria-hidden />
                {t("seat.holdTimer", { time: fmt(remaining) })}
              </p>
            ) : null}

            {msg ? (
              <p role="alert" className={cn("flex items-start gap-2 rounded-xl px-3 py-2.5 text-sm font-semibold", msg.tone === "error" ? "bg-danger-50 text-danger-700" : "bg-mist-100 text-ink-800")}>
                <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                {msg.text}
              </p>
            ) : null}

            <div>
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-bold uppercase tracking-wider text-ink-500">{t("seat.selected")}</h2>
                <span className="text-sm font-bold tabular-nums text-ink-700">{selected.length}/{pax}</span>
              </div>
              <ul className="mt-2 flex min-h-9 flex-wrap gap-2">
                {sortedSelected.length === 0 ? <li className="text-sm text-ink-300">—</li> : null}
                {sortedSelected.map((s) => (
                  <li key={s}>
                    <button type="button" onClick={() => toggle(s)} className="flex items-center gap-1 rounded-lg bg-flame-500 px-2.5 py-1.5 text-sm font-bold text-ink-950 hover:bg-flame-400" aria-label={`${s} ✕`}>
                      {s}
                      <X className="h-3.5 w-3.5" aria-hidden />
                    </button>
                  </li>
                ))}
              </ul>
            </div>

            <div className="border-t border-dashed border-ink-900/15 pt-4">
              <div className="flex items-end justify-between">
                <span className="text-sm font-bold uppercase tracking-wider text-ink-500">
                  {t("payment.total")}
                  {selected.length > 1 ? <span className="ml-1 normal-case tracking-normal text-ink-300">({selected.length} × {dualPrice(trip.fareUsdCents, fx).usdLabel})</span> : null}
                </span>
                <div className="text-right">
                  <p className="font-display text-4xl font-extrabold leading-none text-brand-600 tabular-nums">{total.usdLabel}</p>
                  <p className="mt-1 text-sm font-bold tabular-nums text-ink-800">{total.idrLabel}</p>
                </div>
              </div>
              <p className="mt-2 text-right text-[11px] font-medium text-ink-500">{t("payment.exchangeRate")}: {formatRate(fx)}</p>
            </div>

            {ready ? (
              <Link
                href={`/${locale}/booking/passengers?trip=${encodeURIComponent(trip.id)}&seats=${sortedSelected.join(",")}&from=${trip.from.code}&to=${trip.to.code}`}
                className={cn(buttonVariants({ variant: "gold", size: "lg" }), "w-full")}
              >
                {t("seat.continue")}
                <ArrowRight className="h-5 w-5" />
              </Link>
            ) : (
              <span aria-disabled className={cn(buttonVariants({ variant: "gold", size: "lg" }), "w-full cursor-not-allowed opacity-45")}>
                {t("seat.continue")}
              </span>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}

function Legend({ swatch, label }: { swatch: string; label: string }) {
  return (
    <li className="flex items-center gap-1.5 text-ink-700">
      <span className={cn("h-4 w-4 rounded-t-md rounded-b-sm border-2", swatch)} aria-hidden />
      {label}
    </li>
  );
}

function RowCells({
  row,
  columns,
  seats,
  selected,
  onToggle,
  t,
}: {
  row: number;
  columns: readonly string[];
  seats: Record<string, SeatState>;
  selected: string[];
  onToggle: (seat: string) => void;
  t: ReturnType<typeof createT>;
}) {
  return (
    <>
      <span className="flex items-center justify-end pr-1 text-[11px] font-bold tabular-nums text-ink-300" aria-hidden>
        {row}
      </span>
      {columns.map((c, i) => (c === "_" ? <span key={`${row}-aisle-${i}`} aria-hidden /> : <SeatButton key={`${row}${c}`} id={`${row}${c}`} seats={seats} selected={selected} onToggle={onToggle} t={t} />))}
    </>
  );
}

function SeatButton({
  id,
  seats,
  selected,
  onToggle,
  t,
  narrow = false,
}: {
  id: string;
  seats: Record<string, SeatState>;
  selected: string[];
  onToggle: (seat: string) => void;
  t: ReturnType<typeof createT>;
  narrow?: boolean;
}) {
  const mine = selected.includes(id);
  const state = seats[id];
  const unknown = state === undefined;
  const heldByOther = state === "HELD" && !mine;
  const sold = state === "SOLD";
  const label = `${id} — ${mine ? t("seat.selected") : sold ? t("seat.sold") : heldByOther ? t("seat.held") : t("seat.available")}`;
  return (
    <button
      type="button"
      onClick={() => onToggle(id)}
      disabled={unknown || sold || heldByOther}
      aria-pressed={mine}
      aria-label={label}
      title={label}
      className={cn(
        "seat relative flex h-12 items-end justify-center rounded-t-xl rounded-b-md border-2 pb-1 text-[11px] font-bold",
        narrow ? "w-[2.4rem]" : "w-11",
        mine && "border-flame-600 bg-flame-500 text-ink-950 shadow-glow",
        !mine && !sold && !heldByOther && !unknown && "border-brand-300 bg-white text-ink-800 hover:border-brand-500 hover:bg-brand-50",
        heldByOther && "cursor-not-allowed border-ink-300 bg-ink-300/40 text-ink-500 [background-image:repeating-linear-gradient(45deg,transparent_0_4px,rgb(0_0_0/.12)_4px_6px)]",
        sold && "cursor-not-allowed border-ink-900 bg-ink-800 text-ink-500",
        unknown && "animate-pulse-soft border-ink-300/50 bg-ink-300/20",
      )}
    >
      <span aria-hidden className="absolute inset-x-1.5 top-1 h-1.5 rounded-full bg-current opacity-25" />
      {heldByOther ? <Lock className="h-3.5 w-3.5" aria-hidden /> : sold ? <X className="h-3.5 w-3.5" aria-hidden /> : id}
    </button>
  );
}
