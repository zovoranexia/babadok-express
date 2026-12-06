import { HttpException, HttpStatus, Injectable, Logger, UnauthorizedException, type OnModuleInit } from "@nestjs/common";
import { createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { DbService } from "../db/db.service";
import { devSecret, loadKey } from "../security/pii-crypto";

export type StaffRole = "SUPER_ADMIN" | "OPERATOR_ADMIN" | "MANIFEST_ADMIN" | "AGENT" | "CONDUCTOR";
export const STAFF_ROLES: readonly StaffRole[] = ["SUPER_ADMIN", "OPERATOR_ADMIN", "MANIFEST_ADMIN", "AGENT", "CONDUCTOR"];

export interface StaffIdentity {
  id: string;
  email: string;
  name: string;
  role: StaffRole;
}

const TOKEN_TTL_MS = 12 * 3600_000;
/**
 * A conductor's session must outlast a 14½-hour cross-border run, including hours without signal, and the offline queue can
 * only be flushed with a valid token — so conductor sessions last 36 h. (Everything else: 12 h.)
 */
const tokenTtlMs = (role: StaffRole) => (role === "CONDUCTOR" ? 36 * 3600_000 : TOKEN_TTL_MS);
const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `scrypt$${salt.toString("base64")}$${scryptSync(password, salt, 64).toString("base64")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [scheme, saltB64, hashB64] = stored.split("$");
  if (scheme !== "scrypt" || !saltB64 || !hashB64) return false;
  const expected = Buffer.from(hashB64, "base64");
  const actual = scryptSync(password, Buffer.from(saltB64, "base64"), expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Staff identity, stored in `users` (role ≠ CUSTOMER). Passwords are scrypt hashes; tokens are HMAC-signed and re-checked
 * against the database on every request, so deactivating a user or changing their role takes effect immediately.
 *
 * Outside production the four *@babadok.test dev accounts are (re)created at start-up with a password that is generated
 * once, kept in the git-ignored dev file and printed in the console (or taken from STAFF_DEV_PASSWORD). In production
 * nothing is seeded — create accounts with `pnpm staff:create`.
 */
@Injectable()
export class StaffService implements OnModuleInit {
  private readonly log = new Logger(StaffService.name);
  private readonly failures = new Map<string, { count: number; lockedUntil: number }>(); // per process; move to Redis for multiple API instances
  private readonly key: Buffer;
  /** A hash to burn time on when the email is unknown, so response time doesn't reveal which emails exist. */
  private readonly dummyHash = hashPassword(randomBytes(8).toString("hex"));

  constructor(private readonly db: DbService) {
    this.key = loadKey(process.env.STAFF_TOKEN_KEY, "STAFF_TOKEN_KEY");
  }

  async onModuleInit() {
    if (process.env.NODE_ENV !== "production") await this.seedDevAccounts();
  }

  /** Create or update a staff account (used by the dev seed and by the `staff:create` CLI). */
  async upsert(email: string, name: string, role: StaffRole, password: string): Promise<StaffIdentity> {
    const rows = await this.db.query<{ id: string }>(
      `INSERT INTO users (email, full_name, role, password_hash, is_active) VALUES ($1,$2,$3,$4,true)
       ON CONFLICT (email) DO UPDATE SET full_name = EXCLUDED.full_name, role = EXCLUDED.role, password_hash = EXCLUDED.password_hash, is_active = true
       RETURNING id`,
      [email.trim().toLowerCase(), name, role, hashPassword(password)],
    );
    return { id: rows[0]!.id, email: email.trim().toLowerCase(), name, role };
  }

  /** Link a login to a crew member so the Conductor app shows the trips that person is assigned to. */
  async linkCrew(email: string, crewName: string): Promise<void> {
    const res = await this.db.query<{ id: string }>(
      `UPDATE crew_members SET user_id = (SELECT id FROM users WHERE email = $1) WHERE full_name = $2 AND (user_id IS NULL OR user_id = (SELECT id FROM users WHERE email = $1)) RETURNING id`,
      [email.trim().toLowerCase(), crewName],
    );
    if (res.length === 0) this.log.warn(`could not link ${email} to crew member "${crewName}" (unknown name, or already linked to another login)`);
  }

  async seedDevAccounts() {
    // Stable across restarts (kept in the git-ignored dev file), so the same password keeps working while you develop.
    const password = process.env.STAFF_DEV_PASSWORD || devSecret("STAFF_DEV_PASSWORD", () => randomBytes(9).toString("base64url"));
    const accounts: Array<[string, string, StaffRole]> = [
      ["super@babadok.test", "Super Admin", "SUPER_ADMIN"],
      ["ops@babadok.test", "Operations Manager", "OPERATOR_ADMIN"],
      ["manifest@babadok.test", "Manifest Officer", "MANIFEST_ADMIN"],
      ["agent@babadok.test", "Loket Agent", "AGENT"],
      ["conductor@babadok.test", "Maria Seran (Conductor)", "CONDUCTOR"],
    ];
    for (const [email, name, role] of accounts) await this.upsert(email, name, role, password);
    // The dev conductor login is Maria Seran from the seed crew, so trips assigned to her appear in the Conductor app.
    await this.linkCrew("conductor@babadok.test", "Maria Seran");
    this.log.warn(`DEV staff accounts (${accounts.map((a) => a[0]).join(", ")}) — password: ${process.env.STAFF_DEV_PASSWORD ? "(from STAFF_DEV_PASSWORD)" : password}`);
  }

  async login(email: string, password: string, ip: string): Promise<{ token: string; staff: StaffIdentity; expiresAt: string }> {
    const norm = email.trim().toLowerCase();
    const fkey = `${norm}|${ip}`;
    const f = this.failures.get(fkey);
    if (f && f.lockedUntil > Date.now()) throw new HttpException({ code: "TOO_MANY_ATTEMPTS", retryAfterSeconds: Math.ceil((f.lockedUntil - Date.now()) / 1000) }, HttpStatus.TOO_MANY_REQUESTS);

    const rows = await this.db.query<{ id: string; email: string; full_name: string; role: StaffRole; password_hash: string | null; is_active: boolean }>(
      "SELECT id, email, full_name, role, password_hash, is_active FROM users WHERE email = $1 AND role = ANY($2::user_role[])",
      [norm, STAFF_ROLES],
    );
    const user = rows[0];
    const ok = verifyPassword(password, user?.password_hash ?? this.dummyHash) && !!user && user.is_active;
    if (!ok || !user) {
      const count = (f?.count ?? 0) + 1;
      this.failures.set(fkey, { count, lockedUntil: count >= MAX_FAILURES ? Date.now() + LOCK_MS : 0 });
      throw new UnauthorizedException({ code: "INVALID_CREDENTIALS" });
    }
    this.failures.delete(fkey);
    const staff: StaffIdentity = { id: user.id, email: user.email, name: user.full_name, role: user.role };
    const exp = Date.now() + tokenTtlMs(staff.role);
    return { token: this.sign({ ...staff, exp }), staff, expiresAt: new Date(exp).toISOString() };
  }

  private sign(payload: StaffIdentity & { exp: number }): string {
    const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
    return `${body}.${createHmac("sha256", this.key).update(body).digest("base64url")}`;
  }

  /** Returns the identity for a valid, unexpired token of a still-active user — otherwise null. */
  async verify(token: string | undefined): Promise<StaffIdentity | null> {
    if (!token) return null;
    const [body, sig] = token.split(".");
    if (!body || !sig) return null;
    const expected = createHmac("sha256", this.key).update(body).digest("base64url");
    const a = Buffer.from(sig);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    try {
      const p = JSON.parse(Buffer.from(body, "base64url").toString()) as StaffIdentity & { exp: number };
      if (typeof p.exp !== "number" || p.exp < Date.now()) return null;
      const rows = await this.db.query<{ id: string; email: string; full_name: string; role: StaffRole }>(
        "SELECT id, email, full_name, role FROM users WHERE id = $1 AND is_active AND role = ANY($2::user_role[])",
        [p.id, STAFF_ROLES],
      );
      const live = rows[0];
      if (!live || live.role !== p.role) return null; // role changes / deactivation take effect immediately
      return { id: live.id, email: live.email, name: live.full_name, role: live.role };
    } catch {
      return null;
    }
  }
}
