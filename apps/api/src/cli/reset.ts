import { Pool } from "pg";
import { DEV_DATABASE_URL } from "../db/db.service";
import { migrate } from "../db/migrate";

/** `pnpm db:reset` — DEV ONLY. Drops everything in the database and re-applies all migrations. Refuses to run in production. */
async function main() {
  if (process.env.NODE_ENV === "production") throw new Error("db:reset is disabled in production");
  const url = process.env.DATABASE_URL ?? DEV_DATABASE_URL;
  if (!/localhost|127\.0\.0\.1/.test(url)) throw new Error(`Refusing to reset a non-local database (${new URL(url).host})`);
  const pool = new Pool({ connectionString: url });
  try {
    await pool.query("DROP SCHEMA public CASCADE; CREATE SCHEMA public;");
    const applied = await migrate(pool, (m) => console.log(m));
    console.log(`Reset complete — ${applied.length} migrations applied.`);
  } finally {
    await pool.end();
  }
}
main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
