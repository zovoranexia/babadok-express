import { Injectable, Logger, type OnApplicationShutdown, type OnModuleInit } from "@nestjs/common";
import { FxService } from "../catalog/fx.service";
import { DbService } from "../db/db.service";
import { CommsWorker } from "./comms.worker";
import { RetentionWorker } from "./retention.worker";

export type JobName = "comms" | "fx" | "pii-retention";

interface Job {
  name: JobName;
  everyMs: number;
  firstRunMs: number;
  /** Leave a row in `job_runs` only when something happened (comms ticks every few seconds and is mostly idle). */
  recordWhen: (detail: Record<string, unknown>) => boolean;
  run: () => Promise<Record<string, unknown>>;
}

export const JOB_NAMES: readonly JobName[] = ["comms", "fx", "pii-retention"];
export const isJobName = (s: string): s is JobName => (JOB_NAMES as readonly string[]).includes(s);

/** How often each job is meant to run (also what the back-office compares "last ran" against). */
export const jobIntervalMs = (name: JobName): number =>
  name === "comms" ? Number(process.env.COMMS_INTERVAL_MS ?? 5_000) : name === "fx" ? Number(process.env.FX_INTERVAL_MS ?? 3_600_000) : Number(process.env.RETENTION_INTERVAL_MS ?? 6 * 3_600_000);

export const workersEnabled = () => (process.env.WORKERS_ENABLED === "true" ? true : process.env.WORKERS_ENABLED === "false" ? false : process.env.NODE_ENV !== "test");

/**
 * Runs the background jobs on timers. Each tick takes a Postgres advisory lock named after the job, so with several API/worker
 * processes only one runs a given job at a time (the others skip that tick). A job that fails is logged and tried again next
 * tick; nothing here can take the API down.
 *
 * Deployment shape: in development the API process runs the workers too. In production run them as their own process
 * (`pnpm --filter @babadok/api workers`) and start the API with WORKERS_ENABLED=false.
 */
@Injectable()
export class WorkersService implements OnModuleInit, OnApplicationShutdown {
  private readonly log = new Logger(WorkersService.name);
  private timers: NodeJS.Timeout[] = [];
  private inFlight = new Set<Promise<unknown>>();
  private stopping = false;

  constructor(
    private readonly db: DbService,
    private readonly comms: CommsWorker,
    private readonly fx: FxService,
    private readonly retention: RetentionWorker,
  ) {}

  private readonly jobs: Job[] = [
    { name: "comms", everyMs: jobIntervalMs("comms"), firstRunMs: 2_000, recordWhen: (d) => Number(d.claimed) > 0 || Number(d.unconfigured ?? 0) > 0, run: async () => ({ ...(await this.comms.runOnce()) }) },
    { name: "fx", everyMs: jobIntervalMs("fx"), firstRunMs: 5_000, recordWhen: () => true, run: async () => ({ ...(await this.fx.refresh()) }) },
    { name: "pii-retention", everyMs: jobIntervalMs("pii-retention"), firstRunMs: 60_000, recordWhen: (d) => Number(d.scrubbed) > 0 || Number(d.skipped) > 0, run: async () => ({ ...(await this.retention.runOnce()) }) },
  ];

  onModuleInit() {
    if (!workersEnabled()) return;
    for (const job of this.jobs) {
      const tick = () => void this.track(this.runJob(job.name));
      this.timers.push(setTimeout(tick, job.firstRunMs).unref(), setInterval(tick, job.everyMs).unref());
    }
    this.log.log(`workers running: ${this.jobs.map((j) => `${j.name}/${j.everyMs >= 60_000 ? `${Math.round(j.everyMs / 60_000)}min` : `${j.everyMs / 1000}s`}`).join(", ")}`);
  }

  private track<T>(p: Promise<T>): Promise<T> {
    this.inFlight.add(p);
    void p.finally(() => this.inFlight.delete(p));
    return p;
  }

  /** Run one job now (used by the timers, the CLI and tests). Resolves `null` when another process holds the job's lock. */
  async runJob(name: JobName): Promise<Record<string, unknown> | null> {
    if (this.stopping) return null;
    const job = this.jobs.find((j) => j.name === name)!;
    await this.db.ready;
    const client = await this.db.pool.connect();
    try {
      const got = await client.query<{ ok: boolean }>("SELECT pg_try_advisory_lock(hashtext($1)) AS ok", [`bb-job:${name}`]);
      if (!got.rows[0]?.ok) return null;
      try {
        const started = new Date();
        let detail: Record<string, unknown>;
        let ok = true;
        try {
          detail = await job.run();
        } catch (e) {
          ok = false;
          detail = { error: (e as Error).message };
          this.log.error(`job ${name} failed: ${(e as Error).message}`);
        }
        // heartbeat on EVERY run (even an idle comms tick), so the back-office can tell "alive and idle" from "dead"
        await client
          .query(
            `INSERT INTO job_status (job, last_run_at, last_ok_at, last_error, last_detail) VALUES ($1, now(), CASE WHEN $2 THEN now() END, $3, $4)
             ON CONFLICT (job) DO UPDATE SET last_run_at = now(), last_ok_at = CASE WHEN $2 THEN now() ELSE job_status.last_ok_at END, last_error = $3, last_detail = $4`,
            [name, ok, ok ? null : String(detail.error ?? "failed"), JSON.stringify(detail)],
          )
          .catch(() => undefined);
        if (!ok || job.recordWhen(detail)) {
          await client.query("INSERT INTO job_runs (job, started_at, finished_at, ok, detail) VALUES ($1,$2,now(),$3,$4)", [name, started, ok, JSON.stringify(detail)]).catch(() => undefined);
        }
        return detail;
      } finally {
        await client.query("SELECT pg_advisory_unlock(hashtext($1))", [`bb-job:${name}`]).catch(() => undefined);
      }
    } finally {
      client.release();
    }
  }

  async onApplicationShutdown() {
    this.stopping = true;
    this.timers.forEach((t) => clearTimeout(t));
    await Promise.race([Promise.allSettled([...this.inFlight]), new Promise((r) => setTimeout(r, 10_000))]);
  }
}
