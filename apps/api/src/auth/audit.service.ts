import { Injectable } from "@nestjs/common";
import { DbService } from "../db/db.service";
import type { StaffIdentity } from "./staff.service";

export interface AuditEntry {
  id: number;
  at: string;
  actor: { id: string; email: string; role: string } | null;
  action: string;
  entity: string;
  entityId?: string;
  ip?: string;
  detail: Record<string, unknown>;
}

/**
 * Append-only record of who touched sensitive data (table `audit_log`, immutable by trigger). Viewing or exporting a
 * passport is an auditable event — not only changing it. NEVER put PII values in `detail`; record ids and decisions instead.
 * Callers `await` it: if the audit write fails, the sensitive action must not proceed unrecorded.
 */
@Injectable()
export class AuditService {
  constructor(private readonly db: DbService) {}

  async log(actor: StaffIdentity | null, action: string, entity: string, entityId?: string, detail: Record<string, unknown> = {}, ip?: string): Promise<void> {
    await this.db.query(
      `INSERT INTO audit_log (actor_id, actor_email, actor_role, action, entity, entity_id, ip, detail) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [actor?.id ?? null, actor?.email ?? (typeof detail.email === "string" ? detail.email : null), actor?.role ?? null, action, entity, entityId ?? null, ip ?? null, JSON.stringify(detail)],
    );
  }

  async list(opts: { action?: string; limit?: number } = {}): Promise<AuditEntry[]> {
    const rows = await this.db.query<{ id: number; at: Date; actor_id: string | null; actor_email: string | null; actor_role: string | null; action: string; entity: string; entity_id: string | null; ip: string | null; detail: Record<string, unknown> }>(
      `SELECT * FROM audit_log WHERE ($1::text IS NULL OR action LIKE $1 || '%') ORDER BY id DESC LIMIT $2`,
      [opts.action ?? null, Math.min(opts.limit ?? 100, 1000)],
    );
    return rows.map((r) => ({
      id: Number(r.id),
      at: new Date(r.at).toISOString(),
      actor: r.actor_role ? { id: r.actor_id ?? "", email: r.actor_email ?? "", role: r.actor_role } : null,
      action: r.action,
      entity: r.entity,
      entityId: r.entity_id ?? undefined,
      ip: r.ip ?? undefined,
      detail: r.detail,
    }));
  }
}
