import { BadRequestException, Body, ConflictException, Controller, Get, NotFoundException, Param, Post, Query, UseGuards } from "@nestjs/common";
import { z } from "zod";
import { AuditService } from "../auth/audit.service";
import { ClientIp, CurrentStaff, Roles, StaffGuard } from "../auth/auth.guard";
import type { StaffIdentity } from "../auth/staff.service";
import { FxService } from "../catalog/fx.service";
import { DbService } from "../db/db.service";
import { CommsWorker } from "./comms.worker";
import { maskRecipient, type Channel } from "./outbox";
import { retentionDays } from "./retention.worker";
import { JOB_NAMES, WorkersService, isJobName, jobIntervalMs, type JobName } from "./workers.service";

export type Health = "healthy" | "late" | "failing" | "never";

/** "healthy" = ran recently and succeeded; "late" = hasn't run for 3 intervals; "failing" = the last run threw; "never" = no heartbeat yet. */
export function healthOf(row: { last_run_at: Date; last_error: string | null } | undefined, everyMs: number, now = Date.now()): Health {
  if (!row) return "never";
  if (row.last_error) return "failing";
  return now - row.last_run_at.getTime() > 3 * everyMs + 30_000 ? "late" : "healthy";
}

const overrideSchema = z.object({ idrPerUsd: z.number().finite(), confirmLargeChange: z.boolean().optional() });
const STATUSES = ["QUEUED", "SENT", "FAILED"] as const;
const CHANNELS = ["EMAIL", "WHATSAPP", "SMS", "PUSH"] as const;
/** An override this far from the market rate needs an explicit confirmation (a typo like 1630 instead of 16300 would reprice every sale). */
export const FAR_FROM_MARKET = 0.15;

/**
 * Back-office view of the background workers: the message outbox, job health, and the exchange rate. Operations and super admins only.
 * Everything that changes something is audit-logged (ids and decisions, never message text or contact details).
 */
@Controller("admin")
@UseGuards(StaffGuard)
@Roles("OPERATOR_ADMIN")
export class WorkersAdminController {
  constructor(
    private readonly db: DbService,
    private readonly audit: AuditService,
    private readonly fx: FxService,
    private readonly workers: WorkersService,
    private readonly comms: CommsWorker,
  ) {}

  // ───────────────────────── messages ─────────────────────────

  @Get("messages")
  async messages(@Query("status") status?: string, @Query("channel") channel?: string, @Query("q") q?: string, @Query("limit") limit?: string) {
    const st = (STATUSES as readonly string[]).includes(status ?? "") ? status! : null;
    const ch = (CHANNELS as readonly string[]).includes(channel ?? "") ? channel! : null;
    const ref = q?.trim().toUpperCase().replace(/[^A-Z0-9-]/g, "") || null;
    const n = Math.min(200, Math.max(1, Number(limit) || 50));

    const [rows, sum] = await Promise.all([
      this.db.query<{ id: string; reference: string | null; channel: Channel; template: string; locale: string; recipient: string; status: string; attempts: number; last_error: string | null; send_after: Date; sent_at: Date | null; provider_ref: string | null; created_at: Date; locked_until: Date | null }>(
        `SELECT n.id, b.reference, n.channel, n.template, n.locale, n.recipient, n.status, n.attempts, n.last_error, n.send_after, n.sent_at, n.provider_ref, n.created_at, n.locked_until
           FROM notifications n LEFT JOIN bookings b ON b.id = n.booking_id
          WHERE ($1::notification_status IS NULL OR n.status = $1::notification_status)
            AND ($2::notification_channel IS NULL OR n.channel = $2::notification_channel)
            AND ($3::text IS NULL OR b.reference LIKE $3 || '%')
          ORDER BY n.created_at DESC, n.id DESC LIMIT $4`,
        [st, ch, ref, n],
      ),
      this.db.query<{ queued: number; due: number; sent24h: number; failed7d: number; oldest_wait: number | null }>(
        `SELECT count(*) FILTER (WHERE status = 'QUEUED')::int AS queued,
                count(*) FILTER (WHERE status = 'QUEUED' AND send_after <= now())::int AS due,
                count(*) FILTER (WHERE status = 'SENT' AND sent_at > now() - interval '24 hours')::int AS sent24h,
                count(*) FILTER (WHERE status = 'FAILED' AND created_at > now() - interval '7 days')::int AS failed7d,
                extract(epoch FROM now() - min(send_after) FILTER (WHERE status = 'QUEUED' AND send_after <= now()))::float AS oldest_wait
           FROM notifications`,
      ),
    ]);
    const s = sum[0]!;
    return {
      summary: { queued: s.queued, due: s.due, sent24h: s.sent24h, failed7d: s.failed7d, oldestWaitSeconds: s.oldest_wait == null ? null : Math.round(s.oldest_wait) },
      providers: (["EMAIL", "WHATSAPP", "SMS"] as Channel[]).map((c) => ({ channel: c, kind: this.comms.providers.get(c)?.kind ?? (this.comms.providers.has(c) ? "unknown" : null) })),
      items: rows.map((r) => ({
        id: r.id,
        reference: r.reference,
        channel: r.channel,
        template: r.template,
        locale: r.locale,
        recipient: maskRecipient(r.channel, r.recipient),
        status: r.status as (typeof STATUSES)[number],
        attempts: r.attempts,
        lastError: r.last_error,
        sendAfter: r.send_after.toISOString(),
        sentAt: r.sent_at?.toISOString() ?? null,
        providerRef: r.provider_ref,
        createdAt: r.created_at.toISOString(),
        sending: !!r.locked_until && r.locked_until.getTime() > Date.now(),
        canRetry: r.status === "FAILED" && r.recipient !== "[erased]",
        canCancel: r.status === "QUEUED",
      })),
    };
  }

  /** Put a FAILED message back in the queue (e.g. after fixing credentials). Messages whose recipient was erased by the retention policy can't come back. */
  @Post("messages/:id/retry")
  async retry(@Param("id") id: string, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    this.assertUuid(id);
    const res = await this.db.query<{ id: string }>(
      `UPDATE notifications SET status = 'QUEUED', attempts = 0, send_after = now(), locked_until = NULL, last_error = 'retried by staff (was: ' || coalesce(last_error, 'no error recorded') || ')'
        WHERE id = $1 AND status = 'FAILED' AND recipient <> '[erased]' RETURNING id`,
      [id],
    );
    if (res.length === 0) throw (await this.exists(id)) ? new ConflictException({ code: "NOT_RETRYABLE" }) : new NotFoundException();
    await this.audit.log(staff, "message.retry", "notification", id, {}, ip);
    return { id, status: "QUEUED" };
  }

  /** Stop a queued message from being sent (it is kept, marked FAILED, so the history stays complete). */
  @Post("messages/:id/cancel")
  async cancel(@Param("id") id: string, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    this.assertUuid(id);
    const res = await this.db.query<{ id: string }>(
      `UPDATE notifications SET status = 'FAILED', last_error = 'cancelled by staff', locked_until = NULL WHERE id = $1 AND status = 'QUEUED' RETURNING id`,
      [id],
    );
    if (res.length === 0) throw (await this.exists(id)) ? new ConflictException({ code: "NOT_CANCELLABLE" }) : new NotFoundException();
    await this.audit.log(staff, "message.cancel", "notification", id, {}, ip);
    return { id, status: "FAILED" };
  }

  private assertUuid(id: string) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) throw new BadRequestException({ code: "BAD_ID" });
  }
  private async exists(id: string) {
    return (await this.db.query("SELECT 1 FROM notifications WHERE id = $1", [id])).length > 0;
  }

  // ───────────────────────── jobs ─────────────────────────

  @Get("jobs")
  async jobs() {
    const [status, runs, due, backlog] = await Promise.all([
      this.db.query<{ job: string; last_run_at: Date; last_ok_at: Date | null; last_error: string | null; last_detail: Record<string, unknown> }>("SELECT * FROM job_status"),
      this.db.query<{ id: number; job: string; started_at: Date; finished_at: Date | null; ok: boolean | null; detail: Record<string, unknown> }>("SELECT id, job, started_at, finished_at, ok, detail FROM job_runs ORDER BY id DESC LIMIT 40"),
      this.db.query<{ n: number }>(
        `SELECT count(*)::int AS n FROM passengers p JOIN schedules s ON s.id = p.schedule_id WHERE p.pii_scrubbed_at IS NULL AND s.arrives_at < now() - make_interval(days => $1)`,
        [retentionDays()],
      ),
      this.db.query<{ n: number }>("SELECT count(*)::int AS n FROM notifications WHERE status = 'QUEUED' AND send_after <= now()"),
    ]);
    const now = Date.now();
    return {
      workersInThisProcess: process.env.WORKERS_ENABLED !== "false" && process.env.NODE_ENV !== "test",
      jobs: JOB_NAMES.map((name) => {
        const row = status.find((r) => r.job === name);
        const everyMs = jobIntervalMs(name);
        return {
          name,
          everyMs,
          health: healthOf(row, everyMs, now),
          lastRunAt: row?.last_run_at.toISOString() ?? null,
          lastOkAt: row?.last_ok_at?.toISOString() ?? null,
          lastError: row?.last_error ?? null,
          lastDetail: row?.last_detail ?? null,
        };
      }),
      retention: { days: retentionDays(), dueNow: due[0]!.n },
      outbox: { dueNow: backlog[0]!.n },
      runs: runs.map((r) => ({ id: Number(r.id), job: r.job, startedAt: r.started_at.toISOString(), finishedAt: r.finished_at?.toISOString() ?? null, ok: r.ok, detail: r.detail })),
    };
  }

  /** Run a job right now. If another process is already running it (it holds the job's lock) nothing is started and `ran` is false. */
  @Post("jobs/:name/run")
  async runJob(@Param("name") name: string, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    if (!isJobName(name)) throw new NotFoundException();
    const detail = await this.workers.runJob(name as JobName);
    await this.audit.log(staff, "job.run", "job", name, { ran: detail !== null }, ip);
    return { ran: detail !== null, detail };
  }

  // ───────────────────────── exchange rate ─────────────────────────

  @Get("fx")
  async fxState() {
    const [current, market, history] = await Promise.all([
      this.fx.current(),
      this.fx.market(),
      this.db.query<{ id: number; idr_per_usd: number; source: string; effective_from: Date; set_by: string | null }>(
        `SELECT e.id, e.idr_per_usd, e.source, e.effective_from, u.email AS set_by
           FROM exchange_rates e LEFT JOIN users u ON u.id = e.set_by ORDER BY e.effective_from DESC, e.id DESC LIMIT 30`,
      ),
    ]);
    return {
      current,
      market,
      overrideActive: current.source === "admin-override",
      limits: { min: 1000, max: 100_000, confirmAbovePct: FAR_FROM_MARKET * 100 },
      history: history.map((h) => ({ id: Number(h.id), idrPerUsd: Math.round(Number(h.idr_per_usd)), source: h.source, effectiveFrom: h.effective_from.toISOString(), setBy: h.set_by })),
    };
  }

  /** Pin the rate. New quotes use it at once; bookings already made keep the rate they were quoted at. */
  @Post("fx/override")
  async setOverride(@Body() body: unknown, @CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const p = overrideSchema.safeParse(body);
    if (!p.success) throw new BadRequestException({ code: "BAD_BODY" });
    const market = await this.fx.market();
    if (market) {
      const deviation = Math.abs(p.data.idrPerUsd / market.idrPerUsd - 1);
      if (deviation > FAR_FROM_MARKET && !p.data.confirmLargeChange) {
        throw new BadRequestException({ code: "FX_FAR_FROM_MARKET", market: market.idrPerUsd, deviationPct: Math.round(deviation * 1000) / 10 });
      }
    }
    let rate;
    try {
      rate = await this.fx.setOverride(p.data.idrPerUsd, staff.id);
    } catch (e) {
      if (e instanceof RangeError) throw new BadRequestException({ code: "FX_OUT_OF_RANGE" });
      throw e;
    }
    await this.audit.log(staff, "fx.override", "exchange_rate", undefined, { idrPerUsd: p.data.idrPerUsd, marketIdrPerUsd: market?.idrPerUsd ?? null }, ip);
    return rate;
  }

  /** Stop overriding: back to the market rate (fetched straight away if the feed answers). */
  @Post("fx/override/clear")
  async clearOverride(@CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const rate = await this.fx.clearOverride();
    await this.audit.log(staff, "fx.override.clear", "exchange_rate", undefined, { idrPerUsd: rate.idrPerUsd }, ip);
    return rate;
  }

  @Post("fx/refresh")
  async refresh(@CurrentStaff() staff: StaffIdentity, @ClientIp() ip: string) {
    const out = await this.fx.refresh();
    await this.audit.log(staff, "fx.refresh", "exchange_rate", undefined, { status: out.status }, ip);
    return out;
  }
}
