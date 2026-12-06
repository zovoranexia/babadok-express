"use client";

import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Notice, PageTitle, inputCls } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Channel, MessageRow, MessageStatus, MessagesResponse } from "@/lib/types";
import { timeAgo, utc } from "@/lib/utils";

const TEMPLATE: Record<string, string> = {
  "ticket.confirmed": "E-ticket",
  "ticket.rescheduled": "New departure",
  "booking.cancelled": "Cancellation",
  "passport.reviewed": "Passport result",
};
const CHANNEL: Record<Channel, string> = { EMAIL: "Email", WHATSAPP: "WhatsApp", SMS: "SMS", PUSH: "Push" };
const STATUS_TONE: Record<MessageStatus, "green" | "amber" | "red"> = { SENT: "green", QUEUED: "amber", FAILED: "red" };
const KIND: Record<string, { label: string; tone: "green" | "amber" | "red" | "gray" }> = {
  smtp: { label: "SMTP", tone: "green" },
  twilio: { label: "Twilio", tone: "green" },
  console: { label: "development console (nothing is sent)", tone: "amber" },
  unknown: { label: "configured", tone: "gray" },
};

const wait = (s: number | null) => (s == null ? "nothing waiting" : s < 90 ? `${s} s` : s < 5400 ? `${Math.round(s / 60)} min` : `${Math.round(s / 3600)} h`);

/** The outbox: every e-ticket, cancellation notice and passport result the system has to send, with what happened to it. */
export function MessagesView() {
  const [status, setStatus] = useState("");
  const [channel, setChannel] = useState("");
  const [q, setQ] = useState("");
  const [data, setData] = useState<MessagesResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [auto, setAuto] = useState(true);

  const load = useCallback(async () => {
    const p = new URLSearchParams();
    if (status) p.set("status", status);
    if (channel) p.set("channel", channel);
    if (q.trim()) p.set("q", q.trim());
    try {
      setData(await call<MessagesResponse>(`admin/messages?${p}`));
      setError(null);
    } catch (e) {
      setError(explain(e));
    }
  }, [status, channel, q]);

  useEffect(() => {
    const id = setTimeout(() => void load(), q ? 250 : 0); // small debounce while typing a reference
    return () => clearTimeout(id);
  }, [load, q]);
  useEffect(() => {
    if (!auto) return;
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [auto, load]);

  async function act(m: MessageRow, what: "retry" | "cancel") {
    if (what === "cancel" && !window.confirm("Stop this message from being sent? It stays in the list as failed.")) return;
    setBusy(m.id);
    setOk(null);
    try {
      await call(`admin/messages/${m.id}/${what}`, { method: "POST" });
      setOk(what === "retry" ? "Queued again — the worker will pick it up within seconds." : "Cancelled.");
      await load();
    } catch (e) {
      setError(explain(e));
    } finally {
      setBusy(null);
    }
  }

  const s = data?.summary;
  const missing = data?.providers.filter((p) => p.kind === null) ?? [];

  return (
    <div>
      <PageTitle title="Messages" sub="E-tickets and notices queued for travellers. Recipients are partly hidden; message text is never shown here.">
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-2 text-xs font-bold text-ink-700"><input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} /> Refresh every 10 s</label>
          <Button variant="outline" size="sm" onClick={() => void load()}><RefreshCw className="h-4 w-4" aria-hidden />Refresh</Button>
        </div>
      </PageTitle>

      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}
      {ok ? <div className="mb-4"><Notice tone="ok">{ok}</Notice></div> : null}

      {data ? (
        <>
          <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Tile label="Waiting to send" value={s!.due} sub={s!.due > 0 ? `oldest has waited ${wait(s!.oldestWaitSeconds)}` : "nothing is waiting"} tone={s!.due > 20 ? "red" : s!.due > 0 ? "amber" : "green"} />
            <Tile label="In the queue (incl. retries)" value={s!.queued} sub="not yet delivered" tone="gray" />
            <Tile label="Sent, last 24 h" value={s!.sent24h} sub="accepted by the provider" tone="green" />
            <Tile label="Failed, last 7 days" value={s!.failed7d} sub={s!.failed7d > 0 ? "use Retry once the cause is fixed" : "no failures"} tone={s!.failed7d > 0 ? "red" : "green"} />
          </div>

          <Card className="mb-4 flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3 text-sm">
            <span className="text-xs font-extrabold uppercase tracking-wider text-ink-500">Channels</span>
            {data.providers.map((p) => (
              <span key={p.channel} className="flex items-center gap-2 font-semibold">
                {CHANNEL[p.channel]}
                {p.kind ? <Badge tone={KIND[p.kind]!.tone}>{KIND[p.kind]!.label}</Badge> : <Badge tone="gray">not configured</Badge>}
              </span>
            ))}
          </Card>
          {missing.length > 0 && s!.queued > 0 ? <div className="mb-4"><Notice tone="info">{missing.map((m) => CHANNEL[m.channel]).join(" and ")} {missing.length > 1 ? "have" : "has"} no provider configured here: messages for {missing.length > 1 ? "them" : "it"} wait in the queue until one is set up (see README → Workers).</Notice></div> : null}
        </>
      ) : null}

      <Card className="mb-4 flex flex-wrap items-end gap-3 p-4">
        <Field label="Status"><select value={status} onChange={(e) => setStatus(e.target.value)} className={inputCls}><option value="">All</option><option value="QUEUED">Queued</option><option value="SENT">Sent</option><option value="FAILED">Failed</option></select></Field>
        <Field label="Channel"><select value={channel} onChange={(e) => setChannel(e.target.value)} className={inputCls}><option value="">All</option><option value="EMAIL">Email</option><option value="WHATSAPP">WhatsApp</option><option value="SMS">SMS</option></select></Field>
        <Field label="Booking reference"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="BB-…" className={inputCls} /></Field>
      </Card>

      {!data && !error ? <p className="animate-pulse text-ink-500">Loading…</p> : null}
      {data ? (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <thead className="bg-gradient-to-r from-brand-800 to-brand-900 text-xs uppercase tracking-wider text-brand-100">
              <tr><th className="px-4 py-3">Queued (UTC)</th><th className="px-4 py-3">Booking</th><th className="px-4 py-3">Message</th><th className="px-4 py-3">To</th><th className="px-4 py-3">Status</th><th className="px-4 py-3">What happened</th><th className="px-4 py-3" /></tr>
            </thead>
            <tbody className="divide-y divide-ink-100">
              {data.items.length === 0 ? <tr><td colSpan={7} className="px-4 py-8 text-center font-semibold text-ink-300">No messages match.</td></tr> : null}
              {data.items.map((m) => (
                <tr key={m.id} className="align-top">
                  <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-500">{utc(m.createdAt)}<span className="block text-xs">{timeAgo(m.createdAt)}</span></td>
                  <td className="px-4 py-2.5 font-mono text-xs font-bold">{m.reference ?? "—"}</td>
                  <td className="px-4 py-2.5"><span className="font-semibold">{TEMPLATE[m.template] ?? m.template}</span><span className="block text-xs text-ink-500">{CHANNEL[m.channel]} · {m.locale.toUpperCase()}</span></td>
                  <td className="px-4 py-2.5 font-mono text-xs">{m.recipient}</td>
                  <td className="px-4 py-2.5"><Badge tone={STATUS_TONE[m.status]}>{m.sending ? "sending…" : m.status.toLowerCase()}</Badge></td>
                  <td className="max-w-xs px-4 py-2.5 text-xs text-ink-700">{detail(m)}</td>
                  <td className="whitespace-nowrap px-4 py-2.5 text-right">
                    {m.canRetry ? <Button size="sm" variant="dark" disabled={busy === m.id} onClick={() => void act(m, "retry")}>Retry</Button> : null}
                    {m.canCancel ? <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => void act(m, "cancel")}>Cancel</Button> : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      ) : null}
    </div>
  );
}

function detail(m: MessageRow): React.ReactNode {
  if (m.status === "SENT") return <>Sent {timeAgo(m.sentAt)} after {m.attempts} attempt{m.attempts === 1 ? "" : "s"}{m.providerRef ? <span className="mt-0.5 block truncate font-mono text-[11px] text-ink-500" title={m.providerRef}>{m.providerRef}</span> : null}</>;
  if (m.status === "FAILED") return <span className="font-semibold text-danger-700">{m.lastError ?? "Failed"}<span className="block font-medium text-ink-500">{m.attempts} attempt{m.attempts === 1 ? "" : "s"}</span></span>;
  const due = new Date(m.sendAfter).getTime();
  if (m.attempts > 0) return <>Attempt {m.attempts} failed: {m.lastError ?? "temporary error"}<span className="block text-ink-500">{due > Date.now() ? `next try in ${wait(Math.round((due - Date.now()) / 1000))}` : "retrying now"}</span></>;
  return due > Date.now() ? `scheduled for ${utc(m.sendAfter)}` : "waiting for the worker";
}

function Tile({ label, value, sub, tone }: { label: string; value: number; sub: string; tone: "green" | "amber" | "red" | "gray" }) {
  const ring = { green: "ring-emerald-200", amber: "ring-amber-300", red: "ring-red-300", gray: "ring-ink-900/5" }[tone];
  return (
    <Card className={`p-4 ring-2 ${ring}`}>
      <p className="text-[11px] font-extrabold uppercase tracking-wider text-ink-500">{label}</p>
      <p className="mt-1 font-display text-4xl font-extrabold tabular-nums text-ink-950">{value}</p>
      <p className="text-xs font-medium text-ink-500">{sub}</p>
    </Card>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block min-w-40 text-xs font-extrabold uppercase tracking-wider text-ink-500">{label}<span className="mt-1 block normal-case tracking-normal">{children}</span></label>;
}
