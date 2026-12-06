import { openDB, type DBSchema, type IDBPDatabase } from "idb";
import type { Manifest, OutboxEvent, StoredEvent, TripSummary } from "./types";

/**
 * Everything that must survive a closed tab, a dead battery or a day without signal lives in IndexedDB:
 *   kv        session, language, tracking switch, last sync time
 *   trips     the list of the conductor's trips
 *   manifests the downloaded passenger list per trip (the "server snapshot")
 *   outbox    every scan / checkpoint / GPS point not yet confirmed by the server, in order
 *   results   the server's verdict for events it has processed (so the screen can show it)
 * This module is imported by BOTH the page and the service worker, so it must stay free of DOM APIs.
 */
interface LxDB extends DBSchema {
  kv: { key: string; value: unknown };
  trips: { key: string; value: TripSummary };
  manifests: { key: string; value: Manifest & { savedAt: string } };
  outbox: { key: number; value: StoredEvent; indexes: { byId: string; byTrip: string } };
  results: { key: string; value: { id: string; tripId: string; at: string; status: string; result?: string; passengerId?: string; reason?: string } };
}

let dbp: Promise<IDBPDatabase<LxDB>> | null = null;
export const getDb = () =>
  (dbp ??= openDB<LxDB>("babadok-conductor", 1, {
    upgrade(db) {
      db.createObjectStore("kv");
      db.createObjectStore("trips", { keyPath: "id" });
      db.createObjectStore("manifests", { keyPath: "trip.id" });
      const o = db.createObjectStore("outbox", { keyPath: "seq", autoIncrement: true });
      o.createIndex("byId", "id", { unique: true }); // the same event can never be queued twice
      o.createIndex("byTrip", "tripId");
      db.createObjectStore("results", { keyPath: "id" });
    },
  }));

/** For tests: forget the cached connection. */
export const resetDbHandle = () => {
  dbp = null;
};

export const kv = {
  async get<T>(key: string): Promise<T | undefined> {
    return (await (await getDb()).get("kv", key)) as T | undefined;
  },
  async set(key: string, value: unknown) {
    await (await getDb()).put("kv", value, key);
  },
  async del(key: string) {
    await (await getDb()).delete("kv", key);
  },
};

export const outbox = {
  async add(e: OutboxEvent): Promise<void> {
    try {
      await (await getDb()).add("outbox", { ...e, attempts: 0 } as StoredEvent);
    } catch (err) {
      if ((err as DOMException).name !== "ConstraintError") throw err; // already queued — idempotent
    }
  },
  async all(limit = 500): Promise<StoredEvent[]> {
    const db = await getDb();
    const out: StoredEvent[] = [];
    let cursor = await db.transaction("outbox").store.openCursor();
    while (cursor && out.length < limit) {
      out.push(cursor.value);
      cursor = await cursor.continue();
    }
    return out;
  },
  async forTrip(tripId: string): Promise<StoredEvent[]> {
    return (await (await getDb()).getAllFromIndex("outbox", "byTrip", tripId)).sort((a, b) => a.seq - b.seq);
  },
  async count(): Promise<number> {
    return (await getDb()).count("outbox");
  },
  async remove(ids: string[]) {
    const db = await getDb();
    const tx = db.transaction("outbox", "readwrite");
    for (const id of ids) {
      const hit = await tx.store.index("byId").getKey(id);
      if (hit !== undefined) await tx.store.delete(hit);
    }
    await tx.done;
  },
  async fail(ids: string[], error: string) {
    const db = await getDb();
    const tx = db.transaction("outbox", "readwrite");
    for (const id of ids) {
      const key = await tx.store.index("byId").getKey(id);
      if (key === undefined) continue;
      const row = await tx.store.get(key);
      if (row) await tx.store.put({ ...row, attempts: row.attempts + 1, lastError: error });
    }
    await tx.done;
  },
};

export const snapshots = {
  async save(m: Manifest) {
    await (await getDb()).put("manifests", { ...m, savedAt: new Date().toISOString() });
  },
  async get(tripId: string) {
    return (await getDb()).get("manifests", tripId);
  },
  async remove(tripId: string) {
    await (await getDb()).delete("manifests", tripId);
  },
  async ids(): Promise<string[]> {
    return (await getDb()).getAllKeys("manifests");
  },
};

export const tripsStore = {
  async replace(trips: TripSummary[]) {
    const db = await getDb();
    const tx = db.transaction("trips", "readwrite");
    await tx.store.clear();
    for (const t of trips) await tx.store.put(t);
    await tx.done;
  },
  async all(): Promise<TripSummary[]> {
    return (await getDb()).getAll("trips");
  },
};

export const resultsStore = {
  async put(r: { id: string; tripId: string; status: string; result?: string; passengerId?: string; reason?: string }) {
    await (await getDb()).put("results", { ...r, at: new Date().toISOString() });
  },
  async get(id: string) {
    return (await getDb()).get("results", id);
  },
  /** Keep the verdict list short: a long trip produces thousands of scans. */
  async prune(keep = 400) {
    const db = await getDb();
    const all = await db.getAll("results");
    if (all.length <= keep) return;
    all.sort((a, b) => a.at.localeCompare(b.at));
    const tx = db.transaction("results", "readwrite");
    for (const r of all.slice(0, all.length - keep)) await tx.store.delete(r.id);
    await tx.done;
  },
};

export async function wipeAll() {
  const db = await getDb();
  for (const s of ["kv", "trips", "manifests", "outbox", "results"] as const) await db.clear(s);
}
