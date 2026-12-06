import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Pool } from "pg";

/**
 * Forward-only SQL migrations: db/migrations/NNN_name.sql, applied in order, each in its own transaction and recorded in
 * `schema_migrations`. An advisory lock makes concurrent API instances (or a CLI run during a deploy) take turns instead
 * of racing. Never edit a migration that has shipped — add a new one.
 */
export const MIGRATIONS_DIR = process.env.DB_MIGRATIONS_DIR ?? resolve(__dirname, "../../../../db/migrations");
const LOCK_KEY = 727_274; // arbitrary, stable

export async function migrate(pool: Pool, log: (msg: string) => void = () => undefined): Promise<string[]> {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => /^\d+_.+\.sql$/.test(f)).sort();
  const client = await pool.connect();
  const applied: string[] = [];
  try {
    await client.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    await client.query("CREATE TABLE IF NOT EXISTS schema_migrations (version text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    const done = new Set((await client.query<{ version: string }>("SELECT version FROM schema_migrations")).rows.map((r) => r.version));
    for (const f of files) {
      if (done.has(f)) continue;
      try {
        await client.query("BEGIN");
        await client.query(readFileSync(join(MIGRATIONS_DIR, f), "utf8"));
        await client.query("INSERT INTO schema_migrations (version) VALUES ($1)", [f]);
        await client.query("COMMIT");
      } catch (e) {
        await client.query("ROLLBACK").catch(() => undefined);
        throw new Error(`migration ${f} failed: ${(e as Error).message}`);
      }
      applied.push(f);
      log(`applied ${f}`);
    }
  } finally {
    await client.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
    client.release();
  }
  return applied;
}
