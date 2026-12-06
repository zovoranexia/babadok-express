/**
 * Runs the background workers (comms outbox, FX feed, PII retention) as their own process — the production shape:
 *
 *   WORKERS_ENABLED=false  pnpm --filter @babadok/api start     # the HTTP API
 *   pnpm --filter @babadok/api workers                          # this
 *
 * `--once` runs every job a single time and exits (handy for cron, deploy checks and debugging).
 */
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { AppModule } from "../app.module";
import { WorkersService, type JobName } from "../workers/workers.service";

async function main() {
  const once = process.argv.includes("--once");
  process.env.WORKERS_ENABLED = once ? "false" : "true"; // --once drives the jobs itself, no timers
  const app = await NestFactory.createApplicationContext(AppModule, { logger: ["log", "warn", "error"] });
  app.enableShutdownHooks();
  if (!once) return; // timers keep the process alive; SIGTERM/SIGINT shut it down cleanly

  const workers = app.get(WorkersService);
  for (const job of ["fx", "comms", "pii-retention"] as JobName[]) {
    const out = await workers.runJob(job);
    console.log(`${job}:`, out ?? "skipped (another process holds the lock)");
  }
  await app.close();
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
