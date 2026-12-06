import { createHmac, randomInt, timingSafeEqual } from "node:crypto";

/**
 * Boarding-pass QR payload:  BB1.<passengerId>.<signature>
 * The signature is an HMAC over the passenger id, so a QR can't be forged or edited, and the
 * conductor PWA can reject a fake code OFFLINE (the key is provisioned to the device) without
 * a server round trip. Whether the passenger is verified/boarded is then looked up in the manifest.
 */
const PREFIX = "BB1";

const sig = (passengerId: string, key: Buffer) => createHmac("sha256", key).update(`${PREFIX}.${passengerId}`).digest("base64url").slice(0, 16);

export function signTicket(passengerId: string, key: Buffer): string {
  return `${PREFIX}.${passengerId}.${sig(passengerId, key)}`;
}

export function verifyTicket(code: string, key: Buffer): string | null {
  const parts = code.trim().split(".");
  if (parts.length !== 3 || parts[0] !== PREFIX) return null;
  const [, id, given] = parts as [string, string, string];
  const expected = sig(id, key);
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b) ? id : null;
}

// No 0/O/1/I/L — references get read aloud over WhatsApp and at the loket.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export function newBookingReference(): string {
  let s = "";
  for (let i = 0; i < 6; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return `BB-${s}`;
}
