import { Pool } from "pg";

/**
 * Throw-away Postgres database for integration tests: created from the real migrations by DbService on first use,
 * dropped afterwards. Returns null when Postgres isn't reachable so suites can `describe.skipIf(!db)`.
 *   pnpm infra:up    # Postgres on localhost:5436
 */
const ADMIN_URL = process.env.TEST_DB_ADMIN_URL ?? "postgres://babadok:babadok_dev@localhost:5436/postgres";

export interface TestDb {
  url: string;
  drop: () => Promise<void>;
}

export async function createTestDb(): Promise<TestDb | null> {
  const admin = new Pool({ connectionString: ADMIN_URL, max: 1, connectionTimeoutMillis: 1500 });
  admin.on("error", () => undefined);
  try {
    await admin.query("SELECT 1");
  } catch {
    await admin.end().catch(() => undefined);
    return null;
  }
  const name = `bb_test_${process.pid}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  await admin.query(`CREATE DATABASE ${name}`);
  await admin.end();
  const url = ADMIN_URL.replace(/\/[^/]*$/, `/${name}`);
  return {
    url,
    drop: async () => {
      const a = new Pool({ connectionString: ADMIN_URL, max: 1 });
      a.on("error", () => undefined);
      await a.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch(() => undefined);
      await a.end().catch(() => undefined);
    },
  };
}
