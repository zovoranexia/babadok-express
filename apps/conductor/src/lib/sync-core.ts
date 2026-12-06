import { AuthError, ApiError, NetworkError, api } from "./api";
import { kv, outbox, resultsStore, snapshots } from "./db";
import type { EventResult, OutboxEvent, StoredEvent } from "./types";

/**
 * Replays the offline outbox to the server. Imported by the page AND the service worker (Background Sync), so it uses
 * only fetch + IndexedDB + Web Locks.
 *
 * Guarantees
 *  • nothing is removed from the queue until the server has answered for that exact event;
 *  • every event carries a client id the server applies at most once, so re-sending after a dropped response is harmless;
 *  • one flush at a time (Web Lock) even if the page and the service worker both try;
 *  • losing signal, a 5xx, or an expired login leaves the queue intact — the next flush continues where this stopped;
 *  • one malformed event can never block the ones behind it (it is isolated and discarded with a visible reason).
 */
export type FlushStatus = "ok" | "empty" | "offline" | "auth" | "busy" | "error";
export interface FlushResult {
  status: FlushStatus;
  sent: number;
  applied: number;
  discarded: number;
  remaining: number;
}

const BATCH = 200;
const strip = (e: StoredEvent): OutboxEvent => {
  const { seq: _s, attempts: _a, lastError: _l, queuedAt: _q, ...rest } = e as StoredEvent & { queuedAt: string };
  if (rest.type === "CHECKIN") {
    const { clientResult: _c, passengerId: _p, ...wire } = rest as typeof rest & { clientResult?: string; passengerId?: string };
    return wire as unknown as OutboxEvent;
  }
  return rest as unknown as OutboxEvent;
};

let localBusy = false;

export async function flushOutbox(): Promise<FlushResult> {
  // works in a page (Navigator) and in the service worker (WorkerNavigator): both expose `locks`
  const locks = (typeof navigator !== "undefined" ? (navigator as { locks?: LockManager }).locks : undefined);
  if (locks) {
    const out = await locks.request("bb-flush", { ifAvailable: true }, async (lock) => (lock ? run() : null));
    return out ?? { status: "busy", sent: 0, applied: 0, discarded: 0, remaining: await outbox.count() };
  }
  if (localBusy) return { status: "busy", sent: 0, applied: 0, discarded: 0, remaining: await outbox.count() };
  localBusy = true;
  try {
    return await run();
  } finally {
    localBusy = false;
  }
}

async function run(): Promise<FlushResult> {
  const tally: FlushResult = { status: "empty", sent: 0, applied: 0, discarded: 0, remaining: 0 };

  for (let round = 0; round < 25; round++) {
    const events = await outbox.all(BATCH);
    if (events.length === 0) break;
    tally.status = "ok";

    let resp: Awaited<ReturnType<typeof api.sync>>;
    try {
      resp = await api.sync(events.map(strip));
    } catch (e) {
      if (e instanceof NetworkError) return finish(tally, "offline");
      if (e instanceof AuthError) return finish(tally, "auth");
      if (e instanceof ApiError && e.status === 400 && events.length > 1) {
        // Something in the batch is malformed. Send events one by one so only the bad one is lost.
        const isolated = await isolate(events, tally);
        if (isolated !== "ok") return finish(tally, isolated);
        continue;
      }
      if (e instanceof ApiError && e.status === 400) {
        await discard(events[0]!, "INVALID_EVENT");
        tally.discarded++;
        continue;
      }
      await outbox.fail(events.map((x) => x.id), (e as Error).message);
      return finish(tally, "error");
    }

    tally.sent += events.length;
    const byId = new Map(resp.results.map((r) => [r.id, r]));
    const done: string[] = [];
    const retry: string[] = [];
    for (const ev of events) {
      const r = byId.get(ev.id);
      if (!r) {
        retry.push(ev.id);
        continue;
      }
      if (r.status === "REJECTED" && r.reason === "SERVER_ERROR") {
        retry.push(ev.id); // a transient server problem: keep it
        continue;
      }
      await resultsStore.put({ id: ev.id, tripId: ev.tripId, status: r.status, result: r.result, passengerId: r.passengerId, reason: r.reason });
      if (r.status === "REJECTED") tally.discarded++;
      else tally.applied++;
      done.push(ev.id);
    }
    await outbox.remove(done);
    if (retry.length) await outbox.fail(retry, "server did not confirm");
    for (const m of Object.values(resp.manifests)) await snapshots.save(m); // the server's view replaces our snapshot
    await kv.set("lastSync", resp.serverTime);
    if (retry.length) return finish(tally, "error");
  }

  await resultsStore.prune();
  return finish(tally, tally.status);
}

async function isolate(events: StoredEvent[], tally: FlushResult): Promise<FlushStatus> {
  for (const ev of events) {
    try {
      const r = await api.sync([strip(ev)]);
      const res: EventResult | undefined = r.results[0];
      if (res && !(res.status === "REJECTED" && res.reason === "SERVER_ERROR")) {
        await resultsStore.put({ id: ev.id, tripId: ev.tripId, status: res.status, result: res.result, passengerId: res.passengerId, reason: res.reason });
        await outbox.remove([ev.id]);
        res.status === "REJECTED" ? tally.discarded++ : tally.applied++;
        tally.sent++;
        for (const m of Object.values(r.manifests)) await snapshots.save(m);
      }
    } catch (e) {
      if (e instanceof NetworkError) return "offline";
      if (e instanceof AuthError) return "auth";
      if (e instanceof ApiError && e.status === 400) {
        await discard(ev, "INVALID_EVENT");
        tally.discarded++;
      } else return "error";
    }
  }
  return "ok";
}

async function discard(ev: StoredEvent, reason: string) {
  await resultsStore.put({ id: ev.id, tripId: ev.tripId, status: "REJECTED", reason });
  await outbox.remove([ev.id]);
}

async function finish(t: FlushResult, status: FlushStatus): Promise<FlushResult> {
  return { ...t, status, remaining: await outbox.count() };
}
