import { Global, Injectable, Logger, Module, type OnApplicationShutdown } from "@nestjs/common";
import { Pool, types, type PoolClient, type QueryResultRow } from "pg";
import { migrate } from "./migrate";

// bigint (amounts in minor units) and numeric (FX rate) come back as strings by default; our values fit safely in a double.
types.setTypeParser(20, (v) => Number(v));
types.setTypeParser(1700, (v) => Number(v));

export const DEV_DATABASE_URL = "postgres://babadok:babadok_dev@localhost:5436/babadok";

/**
 * Postgres access. `ready` resolves once migrations have run (unless DB_AUTO_MIGRATE=false, the production setting —
 * run `pnpm db:migrate` as a deploy step instead). Every query waits on it, so nothing can touch a half-built schema.
 */
@Injectable()
export class DbService implements OnApplicationShutdown {
  private readonly log = new Logger(DbService.name);
  readonly pool: Pool;
  readonly ready: Promise<void>;

  constructor() {
    const url = process.env.DATABASE_URL ?? (process.env.NODE_ENV === "production" ? "" : DEV_DATABASE_URL);
    if (!url) throw new Error("DATABASE_URL is required in production");
    this.pool = new Pool({ connectionString: url, max: Number(process.env.DB_POOL_MAX ?? 10), connectionTimeoutMillis: 5000 });
    this.pool.on("error", (e) => this.log.error(`idle client error: ${e.message}`));
    this.ready = process.env.DB_AUTO_MIGRATE === "false" ? Promise.resolve() : migrate(this.pool, (m) => this.log.log(m)).then(() => undefined);
    this.ready.catch((e: Error) => this.log.error(`startup migration failed: ${e.message}`));
  }

  async query<T extends QueryResultRow = Record<string, never>>(text: string, params: unknown[] = []): Promise<T[]> {
    await this.ready;
    return (await this.pool.query<T>(text, params)).rows;
  }

  /** Run `fn` in a transaction: COMMIT if it resolves, ROLLBACK if it throws. */
  async tx<T>(fn: (c: PoolClient) => Promise<T>): Promise<T> {
    await this.ready;
    const c = await this.pool.connect();
    try {
      await c.query("BEGIN");
      const out = await fn(c);
      await c.query("COMMIT");
      return out;
    } catch (e) {
      await c.query("ROLLBACK").catch(() => undefined);
      throw e;
    } finally {
      c.release();
    }
  }

  async onApplicationShutdown() {
    await this.pool.end();
  }
}

@Global()
@Module({ providers: [DbService], exports: [DbService] })
export class DbModule {}

/** Postgres error codes we translate into domain errors. */
export const PG = { uniqueViolation: "23505", exclusionViolation: "23P01", foreignKeyViolation: "23503" } as const;
export const isPgError = (e: unknown, code: string): e is { code: string; constraint?: string } => typeof e === "object" && e !== null && (e as { code?: string }).code === code;
