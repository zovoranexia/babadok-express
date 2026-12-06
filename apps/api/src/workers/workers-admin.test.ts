import Redis from "ioredis";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { localDateKey } from "@babadok/shared";
import type { StaffIdentity } from "../auth/staff.service";
import { searchDepartures } from "../catalog/catalog.data";
import { buildServices, type Services } from "../db/services.testutil";
import { createTestDb, type TestDb } from "../db/test-db.testutil";
import { maskRecipient, type Channel } from "./outbox";
import { ConsoleProvider, type Provider } from "./providers";
import { FAR_FROM_MARKET, WorkersAdminController, healthOf } from "./workers-admin.controller";
import { WorkersService } from "./workers.service";

const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6382";
const probe = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 0, retryStrategy: () => null });
let redisUp = false;
try {
  await probe.connect();
  redisUp = (await probe.ping()) === "PONG";
} catch {
  redisUp = false;
}
probe.disconnect();
const testDb: TestDb | null = redisUp ? await createTestDb() : null;

const PW = "a-long-test-password";
const NOW = Date.now();

describe("pure helpers", () => {
  it("masks recipients: enough to recognise, not to read", () => {
    expect(maskRecipient("EMAIL", "ana.silva@example.com")).toBe("a***@example.com");
    expect(maskRecipient("WHATSAPP", "+67077123456")).toBe("+670•••••456");
    expect(maskRecipient("WHATSAPP", "[erased]")).toBe("[erased]");
    expect(maskRecipient("SMS", "123")).toBe("•••");
  });

  it("judges job health from the last heartbeat", () => {
    const at = (msAgo: number, error: string | null = null) => ({ last_run_at: new Date(NOW - msAgo), last_error: error });
    expect(healthOf(undefined, 5000, NOW)).toBe("never");
    expect(healthOf(at(2_000), 5_000, NOW)).toBe("healthy");
    expect(healthOf(at(60_000), 5_000, NOW)).toBe("late"); // > 3 intervals + 30 s
    expect(healthOf(at(2_000, "boom"), 5_000, NOW)).toBe("failing");
    expect(healthOf(at(2 * 3_600_000), 3_600_000, NOW)).toBe("healthy"); // an hourly job 2 h after its last run is still fine
  });

});

describe.skipIf(!testDb)("back-office worker endpoints (real Postgres + Redis)", () => {
  let redis: Redis;
  let s: Services;
  let ctl: WorkersAdminController;
  let ws: WorkersService;
  let ops: StaffIdentity;
  let agent: StaffIdentity;

  const trip = (days: number) => searchDepartures({ from: "KPG", to: "DIL", date: localDateKey(new Date(Date.now() + days * 86_400_000), "WITA"), busClass: "EXECUTIVE" }, new Date(0))[0]!;

  async function sale(t: ReturnType<typeof trip>, name: string, contact: { email?: string; phone?: string }) {
    const r = (await s.seats.resolve(t.id))!;
    const snap = await s.seats.engine.snapshot(t.id, r.layout.id, r.all);
    const seat = r.all.find((x) => snap.seats[x] === "AVAILABLE")!;
    const out = await s.bookings.createWalkIn({ tripId: t.id, from: "KPG", to: "DIL", seats: [seat], cashCurrency: "USD", contact, passengers: [{ seat, fullName: name, passportNumber: `V${Math.floor(Math.random() * 9e6 + 1e6)}`, nationality: "TLS", passportExpiry: "2034-01-01" }] }, agent);
    return out.booking.reference;
  }
  const auditCount = async (action: string) => Number((await s.db.query<{ n: number }>("SELECT count(*)::int AS n FROM audit_log WHERE action = $1", [action]))[0]!.n);

  beforeAll(async () => {
    redis = new Redis(redisUrl);
    s = await buildServices(testDb!.url, redis);
    ops = await s.staff.upsert("ops@babadok.test", "Ops", "OPERATOR_ADMIN", PW);
    agent = await s.staff.upsert("agent@babadok.test", "Agent", "AGENT", PW);
    ws = new WorkersService(s.db, s.comms, s.fx, s.retention);
    ctl = new WorkersAdminController(s.db, s.audit, s.fx, ws, s.comms);
  });
  afterAll(async () => {
    for (const d of [25, 26]) {
      const keys = await redis.keys(`seat_*:{${trip(d).id}}:*`);
      if (keys.length) await redis.del(...keys);
    }
    await s.db.pool.end();
    redis.disconnect();
    await testDb!.drop();
  });

  describe("messages", () => {
    let ref: string;
    beforeEach(async () => {
      await s.db.query("TRUNCATE notifications");
      ref = await sale(trip(25), "Rui", { email: "rui.santos@example.com", phone: "+6707712345" });
      s.comms.providers = new Map<Channel, Provider>([["EMAIL", new ConsoleProvider("EMAIL")]]);
    });

    it("lists messages with masked recipients, the booking reference, a summary and the provider status", async () => {
      const r = await ctl.messages();
      expect(r.items).toHaveLength(2);
      const mail = r.items.find((i) => i.channel === "EMAIL")!;
      expect(mail).toMatchObject({ reference: ref, template: "ticket.confirmed", status: "QUEUED", recipient: "r***@example.com", canCancel: true, canRetry: false });
      expect(JSON.stringify(r)).not.toMatch(/rui\.santos|7712345|Rui/); // no full address, number or name leaves the API
      expect(r.summary).toMatchObject({ queued: 2, due: 2, sent24h: 0, failed7d: 0 });
      expect(r.summary.oldestWaitSeconds).toBeGreaterThanOrEqual(0);
      expect(r.providers).toEqual([
        { channel: "EMAIL", kind: "console" },
        { channel: "WHATSAPP", kind: null }, // nothing configured: messages for it will wait
        { channel: "SMS", kind: null },
      ]);
    });

    it("filters by status, channel and booking reference", async () => {
      await s.db.query("UPDATE notifications SET status = 'SENT', sent_at = now() WHERE channel = 'EMAIL'");
      expect((await ctl.messages("SENT")).items.map((i) => i.channel)).toEqual(["EMAIL"]);
      expect((await ctl.messages(undefined, "WHATSAPP")).items.map((i) => i.status)).toEqual(["QUEUED"]);
      expect((await ctl.messages(undefined, undefined, ref.slice(0, 5))).items).toHaveLength(2);
      expect((await ctl.messages(undefined, undefined, "BB-NOPE")).items).toHaveLength(0);
      expect((await ctl.messages("bogus", "bogus")).items).toHaveLength(2); // unknown filter values are ignored, not an error
      expect((await ctl.messages(undefined, undefined, undefined, "1")).items).toHaveLength(1);
    });

    it("retry puts a failed message back in the queue; cancel stops a queued one; both are audited and guarded", async () => {
      const [mail, wa] = await s.db.query<{ id: string; channel: string }>("SELECT id, channel FROM notifications ORDER BY channel");
      await s.db.query("UPDATE notifications SET status = 'FAILED', attempts = 6, last_error = '550 mailbox full' WHERE id = $1", [mail!.id]);

      expect(await ctl.retry(mail!.id, ops, "10.0.0.1")).toEqual({ id: mail!.id, status: "QUEUED" });
      const [row] = await s.db.query<{ status: string; attempts: number; last_error: string }>("SELECT status, attempts, last_error FROM notifications WHERE id = $1", [mail!.id]);
      expect(row).toMatchObject({ status: "QUEUED", attempts: 0 });
      expect(row!.last_error).toContain("550 mailbox full");
      await expect(ctl.retry(mail!.id, ops, "10.0.0.1")).rejects.toMatchObject({ response: { code: "NOT_RETRYABLE" } }); // already queued

      expect(await ctl.cancel(wa!.id, ops, "10.0.0.1")).toEqual({ id: wa!.id, status: "FAILED" });
      await expect(ctl.cancel(wa!.id, ops, "10.0.0.1")).rejects.toMatchObject({ response: { code: "NOT_CANCELLABLE" } });
      await expect(ctl.retry("00000000-0000-4000-8000-000000000000", ops, "ip")).rejects.toThrow(/Not Found/i);
      await expect(ctl.retry("not-an-id", ops, "ip")).rejects.toMatchObject({ response: { code: "BAD_ID" } });

      expect(await auditCount("message.retry")).toBe(1);
      expect(await auditCount("message.cancel")).toBe(1);
      const [a] = await s.db.query<{ detail: object }>("SELECT detail FROM audit_log WHERE action = 'message.retry'");
      expect(a!.detail).toEqual({}); // ids only
    });

    it("a message whose recipient was erased by the retention policy can't be retried", async () => {
      const [mail] = await s.db.query<{ id: string }>("SELECT id FROM notifications WHERE channel = 'EMAIL'");
      await s.db.query("UPDATE notifications SET status = 'FAILED', recipient = '[erased]' WHERE id = $1", [mail!.id]);
      expect((await ctl.messages("FAILED")).items[0]).toMatchObject({ recipient: "[erased]", canRetry: false });
      await expect(ctl.retry(mail!.id, ops, "ip")).rejects.toMatchObject({ response: { code: "NOT_RETRYABLE" } });
    });
  });

  describe("jobs", () => {
    it("reports health per job from heartbeats, with the retention backlog and recent runs", async () => {
      expect((await ctl.jobs()).jobs.map((j) => [j.name, j.health])).toEqual([["comms", "never"], ["fx", "never"], ["pii-retention", "never"]]);

      s.fx.fetchFeed = async () => new Response(JSON.stringify({ rates: { IDR: 16400 } }), { status: 200 });
      const run = await ctl.runJob("fx", ops, "ip");
      expect(run).toMatchObject({ ran: true, detail: { status: expect.stringMatching(/updated|unchanged/) } });
      await ws.runJob("comms"); // an idle tick still leaves a heartbeat

      const j = await ctl.jobs();
      expect(j.jobs.find((x) => x.name === "fx")).toMatchObject({ health: "healthy", lastError: null });
      expect(j.jobs.find((x) => x.name === "comms")!.health).toBe("healthy");
      expect(j.jobs.find((x) => x.name === "pii-retention")!.health).toBe("never");
      expect(j.retention).toMatchObject({ days: 7, dueNow: expect.any(Number) });
      expect(j.runs.some((r) => r.job === "fx" && r.ok)).toBe(true);
      expect(await auditCount("job.run")).toBe(1);
    });

    it("a failing job shows as failing; a stale heartbeat shows as late; unknown jobs 404", async () => {
      s.retention.runOnce = async () => {
        throw new Error("db hiccup");
      };
      await ctl.runJob("pii-retention", ops, "ip");
      expect((await ctl.jobs()).jobs.find((x) => x.name === "pii-retention")).toMatchObject({ health: "failing", lastError: "db hiccup" });

      await s.db.query("UPDATE job_status SET last_run_at = now() - interval '10 minutes' WHERE job = 'comms'");
      expect((await ctl.jobs()).jobs.find((x) => x.name === "comms")!.health).toBe("late");
      await expect(ctl.runJob("rm-rf", ops, "ip")).rejects.toThrow(/Not Found/i);
    });
  });

  describe("exchange rate", () => {
    it("shows the current rate, the market rate and the history", async () => {
      s.fx.fetchFeed = async () => new Response(JSON.stringify({ rates: { IDR: 16500 } }), { status: 200 });
      await s.fx.refresh();
      const st = await ctl.fxState();
      expect(st.current).toMatchObject({ idrPerUsd: 16500, source: "mid-market" });
      expect(st.market).toMatchObject({ idrPerUsd: 16500 });
      expect(st).toMatchObject({ overrideActive: false, limits: { min: 1000, max: 100_000, confirmAbovePct: FAR_FROM_MARKET * 100 } });
      expect(st.history[0]).toMatchObject({ idrPerUsd: 16500, source: "mid-market" });
    });

    it("an override needs confirmation when it is far from the market; it is audited with who set it; clearing returns to market", async () => {
      await expect(ctl.setOverride({ idrPerUsd: 1650 }, ops, "ip")).rejects.toMatchObject({ response: { code: "FX_FAR_FROM_MARKET", market: 16500, deviationPct: 90 } }); // a missing zero
      await expect(ctl.setOverride({ idrPerUsd: 5 }, ops, "ip")).rejects.toMatchObject({ response: { code: "FX_FAR_FROM_MARKET" } });
      await expect(ctl.setOverride({ idrPerUsd: 5, confirmLargeChange: true }, ops, "ip")).rejects.toMatchObject({ response: { code: "FX_OUT_OF_RANGE" } });
      await expect(ctl.setOverride({ idrPerUsd: "x" }, ops, "ip")).rejects.toMatchObject({ response: { code: "BAD_BODY" } });

      const rate = await ctl.setOverride({ idrPerUsd: 16900 }, ops, "10.0.0.2"); // +2.4 %: no confirmation needed
      expect(rate).toMatchObject({ idrPerUsd: 16900, source: "admin-override" });
      const st = await ctl.fxState();
      expect(st.overrideActive).toBe(true);
      expect(st.history[0]).toMatchObject({ source: "admin-override", setBy: "ops@babadok.test" });
      expect(st.market!.idrPerUsd).toBe(16500); // the market rate is still tracked underneath
      expect((await ctl.refresh(ops, "ip")).status).toBe("skipped-override");

      s.fx.fetchFeed = async () => new Response(JSON.stringify({ rates: { IDR: 16600 } }), { status: 200 });
      expect(await ctl.clearOverride(ops, "ip")).toMatchObject({ idrPerUsd: 16600, source: "mid-market" });
      expect((await ctl.fxState()).overrideActive).toBe(false);

      const [a] = await s.db.query<{ detail: { idrPerUsd: number; marketIdrPerUsd: number } }>("SELECT detail FROM audit_log WHERE action = 'fx.override'");
      expect(a!.detail).toEqual({ idrPerUsd: 16900, marketIdrPerUsd: 16500 });
      expect(await auditCount("fx.override.clear")).toBe(1);
    });
  });
});
