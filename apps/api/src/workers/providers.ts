import { Logger } from "@nestjs/common";
import { createTransport, type Transporter } from "nodemailer";
import type { Channel } from "./outbox";

/** What a provider needs to send one message. `id` is the outbox row id: use it as the provider-side idempotency / trace key. */
export interface Outgoing {
  id: string;
  to: string;
  subject: string;
  text: string;
  html?: string;
  attachments?: Array<{ filename: string; content: Buffer; contentType: string }>;
}

export interface Provider {
  readonly channel: Channel;
  /** What is behind it, for the back-office: a real service, or the development stand-in. */
  readonly kind?: "smtp" | "twilio" | "console";
  /** Resolve with the provider's reference. Throw `PermanentError` when retrying can't help (bad address, rejected), anything else is retried. */
  send(m: Outgoing): Promise<{ ref: string }>;
}

export class PermanentError extends Error {
  readonly permanent = true;
}

// ───────────────────────────── email (SMTP) ─────────────────────────────
/** SMTP via nodemailer. Dev: Mailpit (docker compose) — set SMTP_URL=smtp://localhost:1028 and read mail at http://localhost:8028. */
export class SmtpProvider implements Provider {
  readonly channel = "EMAIL" as const;
  readonly kind = "smtp" as const;
  private readonly transport: Transporter;
  constructor(url: string, private readonly from: string, transport?: Transporter) {
    const u = transport ? null : new URL(url);
    this.transport =
      transport ??
      createTransport({
        host: u!.hostname,
        port: Number(u!.port || (u!.protocol === "smtps:" ? 465 : 587)),
        secure: u!.protocol === "smtps:",
        auth: u!.username ? { user: decodeURIComponent(u!.username), pass: decodeURIComponent(u!.password) } : undefined,
        connectionTimeout: 10_000,
        socketTimeout: 20_000,
      });
  }

  async send(m: Outgoing) {
    try {
      const info = await this.transport.sendMail({
        from: this.from,
        to: m.to,
        subject: m.subject,
        text: m.text,
        html: m.html,
        attachments: m.attachments,
        messageId: `<${m.id}@babadok.express>`, // same id on a retry → a duplicate is recognisable downstream
      });
      return { ref: info.messageId };
    } catch (e) {
      const code = (e as { responseCode?: number }).responseCode;
      if (typeof code === "number" && code >= 500 && code < 600) throw new PermanentError(`SMTP ${code}: ${(e as Error).message}`);
      throw e;
    }
  }
}

// ───────────────────────────── Twilio (WhatsApp + SMS) ─────────────────────────────
/**
 * Twilio Programmable Messaging over plain HTTPS (no SDK). WhatsApp sends free-form text, which Meta only allows inside a 24 h
 * customer-care window; for production outside it, register templates and send them via TWILIO_CONTENT_SID (see README).
 */
export class TwilioProvider implements Provider {
  readonly kind = "twilio" as const;
  constructor(
    readonly channel: "WHATSAPP" | "SMS",
    private readonly cfg: { accountSid: string; authToken: string; from: string; messagingServiceSid?: string },
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async send(m: Outgoing) {
    const wa = this.channel === "WHATSAPP";
    const body = new URLSearchParams({ To: wa ? `whatsapp:${m.to}` : m.to, Body: `${m.subject}\n\n${m.text}` });
    if (this.cfg.messagingServiceSid && !wa) body.set("MessagingServiceSid", this.cfg.messagingServiceSid);
    else body.set("From", wa ? `whatsapp:${this.cfg.from}` : this.cfg.from);

    const res = await this.fetchImpl(`https://api.twilio.com/2010-04-01/Accounts/${this.cfg.accountSid}/Messages.json`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${this.cfg.accountSid}:${this.cfg.authToken}`).toString("base64")}`, "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { sid?: string; message?: string; code?: number };
    if (res.ok && json.sid) return { ref: json.sid };
    const why = `Twilio ${res.status}${json.code ? ` (${json.code})` : ""}: ${json.message ?? "no detail"}`;
    // 429 and 5xx are the provider's problem and pass; any other 4xx (invalid number, not opted in, bad credentials) will not fix itself.
    if (res.status === 429 || res.status >= 500) throw new Error(why);
    throw new PermanentError(why);
  }
}

// ───────────────────────────── development stand-in ─────────────────────────────
/** Logs instead of sending. Used in development when a channel has no credentials. Never registered in production. */
export class ConsoleProvider implements Provider {
  private readonly log = new Logger("ConsoleProvider");
  readonly kind = "console" as const;
  constructor(readonly channel: Channel) {}
  async send(m: Outgoing) {
    this.log.log(`[${this.channel}] to=${m.to} subject="${m.subject}"${m.attachments?.length ? ` (+${m.attachments.length} attachment)` : ""}\n${m.text}`);
    return { ref: `console:${m.id}` };
  }
}

/**
 * Which channels can be sent right now. Production never fakes a channel: without credentials it is simply absent, its messages
 * stay QUEUED (and the worker says so in its log) until someone configures it. Development falls back to the console.
 */
export function buildProviders(env: NodeJS.ProcessEnv = process.env): Map<Channel, Provider> {
  const prod = env.NODE_ENV === "production";
  const out = new Map<Channel, Provider>();

  if (env.SMTP_URL) out.set("EMAIL", new SmtpProvider(env.SMTP_URL, env.MAIL_FROM ?? "Babadok Express <no-reply@babadok.express>"));
  else if (!prod) out.set("EMAIL", new ConsoleProvider("EMAIL"));

  const sid = env.TWILIO_ACCOUNT_SID;
  const token = env.TWILIO_AUTH_TOKEN;
  if (sid && token) {
    if (env.TWILIO_WHATSAPP_FROM) out.set("WHATSAPP", new TwilioProvider("WHATSAPP", { accountSid: sid, authToken: token, from: env.TWILIO_WHATSAPP_FROM }));
    if (env.TWILIO_SMS_FROM || env.TWILIO_MESSAGING_SERVICE_SID) {
      out.set("SMS", new TwilioProvider("SMS", { accountSid: sid, authToken: token, from: env.TWILIO_SMS_FROM ?? "", messagingServiceSid: env.TWILIO_MESSAGING_SERVICE_SID }));
    }
  }
  if (!prod) {
    if (!out.has("WHATSAPP")) out.set("WHATSAPP", new ConsoleProvider("WHATSAPP"));
    if (!out.has("SMS")) out.set("SMS", new ConsoleProvider("SMS"));
  }
  return out;
}
