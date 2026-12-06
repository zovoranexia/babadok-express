"use client";

import { Play } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card, Notice, PageTitle } from "@/components/ui";
import { call, explain } from "@/lib/client";
import type { Health, JobInfo, JobName, JobsResponse } from "@/lib/types";
import { everyLabel, timeAgo, utc } from "@/lib/utils";

const HEALTH: Record<Health, { label: string; tone: "green" | "amber" | "red" | "gray"; hint: string }> = {
  healthy: { label: "Healthy", tone: "green", hint: "Ran on schedule and succeeded." },
  late: { label: "Late", tone: "amber", hint: "Hasn't reported for several intervals — is the worker process running?" },
  failing: { label: "Failing", tone: "red", hint: "The last run ended in an error." },
  never: { label: "No heartbeat", tone: "gray", hint: "This job has never reported. Start the workers (see README → Workers)." },
};

const TITLE: Record<JobName, string> = { comms: "Messages", fx: "Exchange-rate feed", "pii-retention": "Passport data retention" };

function describe(job: JobInfo, data: JobsResponse): string {
  switch (job.name) {
    case "comms": return `Sends the e-tickets and notices in the outbox by email and WhatsApp. ${data.outbox.dueNow > 0 ? `${data.outbox.dueNow} waiting right now.` : "Nothing waiting."}`;
    case "fx": return "Fetches the USD→IDR market rate and stores it. An admin override pauses this until it is cleared.";
    case "pii-retention": return `Erases passport photos, numbers, names and contact details ${data.retention.days} days after a trip ends. ${data.retention.dueNow > 0 ? `${data.retention.dueNow} traveller${data.retention.dueNow === 1 ? " is" : "s are"} due now.` : "Nobody is due."}`;
  }
}

/** One line a person can read from the last run's counters. */
function outcome(name: JobName, d: Record<string, unknown> | null): string {
  if (!d) return "—";
  const n = (k: string) => Number(d[k] ?? 0);
  if (d.error) return `error: ${String(d.error)}`;
  if (name === "comms") return n("claimed") === 0 ? "idle" : `${n("sent")} sent, ${n("retried")} to retry, ${n("failed")} failed`;
  if (name === "fx") {
    const rate = (d.rate as { idrPerUsd?: number } | undefined)?.idrPerUsd;
    return `${String(d.status).replace(/-/g, " ")}${rate ? ` · ${rate.toLocaleString("en-US")} IDR/USD` : ""}`;
  }
  return n("scrubbed") === 0 && n("skipped") === 0 ? "nobody due" : `${n("scrubbed")} erased, ${n("imagesDeleted")} images deleted${n("skipped") ? `, ${n("skipped")} waiting on storage` : ""}`;
}

export function WorkersView() {
  const [data, setData] = useState<JobsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [running, setRunning] = useState<JobName | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await call<JobsResponse>("admin/jobs"));
      setError(null);
    } catch (e) {
      setError(explain(e));
    }
  }, []);
  useEffect(() => {
    void load();
    const id = setInterval(() => void load(), 10_000);
    return () => clearInterval(id);
  }, [load]);

  async function run(job: JobName) {
    if (job === "pii-retention" && !window.confirm(`Erase now every traveller whose trip ended more than ${data?.retention.days} days ago? This cannot be undone.`)) return;
    setRunning(job);
    setNote(null);
    try {
      const r = await call<{ ran: boolean; detail: Record<string, unknown> | null }>(`admin/jobs/${job}/run`, { method: "POST" });
      setNote(r.ran ? `${TITLE[job]}: ${outcome(job, r.detail)}` : `${TITLE[job]} is already running in another process — nothing was started.`);
      await load();
    } catch (e) {
      setError(explain(e));
    } finally {
      setRunning(null);
    }
  }

  return (
    <div>
      <PageTitle title="Workers" sub="The background jobs behind messages, passport-data retention and the exchange rate." />
      {error ? <div className="mb-4"><Notice tone="error">{error}</Notice></div> : null}
      {note ? <div className="mb-4"><Notice tone="ok">{note}</Notice></div> : null}
      {data && !data.workersInThisProcess ? <div className="mb-4"><Notice tone="info">This API process does not run the workers (they are meant to run as their own process). The health below comes from their heartbeats in the database.</Notice></div> : null}
      {!data && !error ? <p className="animate-pulse text-ink-500">Loading…</p> : null}

      {data ? (
        <>
          <div className="grid gap-4 lg:grid-cols-3">
            {data.jobs.map((j) => {
              const h = HEALTH[j.health];
              return (
                <Card key={j.name} className="flex flex-col p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h2 className="font-display text-2xl font-extrabold text-ink-950">{TITLE[j.name]}</h2>
                    <Badge tone={h.tone}>{h.label}</Badge>
                  </div>
                  <p className="mt-2 text-sm text-ink-700">{describe(j, data)}</p>
                  <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
                    <dt className="font-bold text-ink-500">Runs</dt><dd>every {everyLabel(j.everyMs)}</dd>
                    <dt className="font-bold text-ink-500">Last run</dt><dd title={j.lastRunAt ?? undefined}>{timeAgo(j.lastRunAt)}</dd>
                    <dt className="font-bold text-ink-500">Last success</dt><dd>{timeAgo(j.lastOkAt)}</dd>
                    <dt className="font-bold text-ink-500">Result</dt><dd className={j.lastError ? "font-semibold text-danger-700" : ""}>{j.lastError ? `error: ${j.lastError}` : outcome(j.name, j.lastDetail)}</dd>
                  </dl>
                  <p className="mt-3 text-xs font-medium text-ink-500">{h.hint}</p>
                  <div className="mt-auto pt-4">
                    <Button variant={j.name === "pii-retention" ? "outline" : "dark"} size="sm" disabled={running !== null} onClick={() => void run(j.name)}>
                      <Play className="h-4 w-4" aria-hidden />{running === j.name ? "Running…" : "Run now"}
                    </Button>
                  </div>
                </Card>
              );
            })}
          </div>

          <h2 className="mb-3 mt-8 font-display text-2xl font-extrabold text-ink-950">Recent runs</h2>
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <thead className="bg-gradient-to-r from-brand-800 to-brand-900 text-xs uppercase tracking-wider text-brand-100"><tr><th className="px-4 py-3">Started (UTC)</th><th className="px-4 py-3">Job</th><th className="px-4 py-3">Outcome</th><th className="px-4 py-3">Result</th></tr></thead>
              <tbody className="divide-y divide-ink-100">
                {data.runs.length === 0 ? <tr><td colSpan={4} className="px-4 py-8 text-center font-semibold text-ink-300">Nothing noteworthy yet. Idle message checks are not listed.</td></tr> : null}
                {data.runs.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap px-4 py-2.5 tabular-nums text-ink-500">{utc(r.startedAt)}</td>
                    <td className="px-4 py-2.5 font-semibold">{TITLE[r.job]}</td>
                    <td className="px-4 py-2.5">{r.ok === false ? <Badge tone="red">failed</Badge> : <Badge tone="green">ok</Badge>}</td>
                    <td className="px-4 py-2.5 text-xs text-ink-700">{outcome(r.job, r.detail)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        </>
      ) : null}
    </div>
  );
}
