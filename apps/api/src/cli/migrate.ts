import { Pool } from "pg";
import { DEV_DATABASE_URL } from "../db/db.service";
import { migrate } from "../db/migrate";

/** `pnpm db:migrate` — apply pending migrations (the production deploy step; set DB_AUTO_MIGRATE=false on the API). */
async function main() {
  const url = process.env.DATABASE_URL ?? (process.env.NODE_ENV === "production" ? "" : DEV_DATABASE_URL);
  if (!url) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: url });
  try {
    const applied = await migrate(pool, (m) => console.log(m));
    console.log(applied.length ? `${applied.length} migration(s) applied.` : "Database is up to date.");
  } finally {
    await pool.end();
  }
}
main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
