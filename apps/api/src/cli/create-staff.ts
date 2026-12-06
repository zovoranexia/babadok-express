import { createInterface } from "node:readline";
import { Writable } from "node:stream";
import { Pool } from "pg";
import { DEV_DATABASE_URL } from "../db/db.service";
import { migrate } from "../db/migrate";
import { STAFF_ROLES, hashPassword, type StaffRole } from "../auth/staff.service";

/**
 * `pnpm staff:create <email> "<Full name>" <ROLE>` — create or update a staff account.
 * The password is read from a hidden prompt (or STAFF_PASSWORD for automation) so it never appears in shell history.
 */
function prompt(question: string): Promise<string> {
  let muted = false;
  const out = new Writable({ write(chunk, _e, cb) { if (!muted) process.stdout.write(chunk); cb(); } });
  const rl = createInterface({ input: process.stdin, output: out, terminal: true });
  return new Promise((resolve) => {
    rl.question(question, (answer) => {
      rl.close();
      process.stdout.write("\n");
      resolve(answer);
    });
    muted = true;
  });
}

async function main() {
  const [email, name, role] = process.argv.slice(2);
  if (!email || !name || !role || !(STAFF_ROLES as readonly string[]).includes(role)) {
    throw new Error(`Usage: staff:create <email> "<Full name>" <${STAFF_ROLES.join("|")}>`);
  }
  const password = process.env.STAFF_PASSWORD ?? (await prompt("Password (min 12 characters): "));
  if (password.length < 12) throw new Error("Password must be at least 12 characters");

  const url = process.env.DATABASE_URL ?? (process.env.NODE_ENV === "production" ? "" : DEV_DATABASE_URL);
  if (!url) throw new Error("DATABASE_URL is required");
  const pool = new Pool({ connectionString: url });
  try {
    await migrate(pool);
    await pool.query(
      `INSERT INTO users (email, full_name, role, password_hash, is_active) VALUES ($1,$2,$3::user_role,$4,true)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, is_active = true`,
      [email.trim().toLowerCase(), name, role as StaffRole, hashPassword(password)],
    );
    console.log(`Staff account ready: ${email.trim().toLowerCase()} (${role})`);
  } finally {
    await pool.end();
  }
}
main().catch((e: Error) => {
  console.error(e.message);
  process.exit(1);
});
