import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { blindIndex, blindIndexEquals, decryptField, encryptField, passportObjectKey } from "./pii-crypto";

const key = randomBytes(32);

describe("pii-crypto", () => {
  it("round-trips and never stores plaintext", () => {
    const blob = encryptField("X1234567", key, "passengers:abc:passport_number");
    expect(blob.toString("utf8")).not.toContain("X1234567");
    expect(decryptField(blob, key, "passengers:abc:passport_number")).toBe("X1234567");
  });
  it("uses a fresh IV each time", () => {
    expect(encryptField("same", key, "a").equals(encryptField("same", key, "a"))).toBe(false);
  });
  it("rejects tampering and ciphertext moved to another row (AAD)", () => {
    const blob = encryptField("X1234567", key, "passengers:abc:passport_number");
    expect(() => decryptField(blob, key, "passengers:OTHER:passport_number")).toThrow();
    const bad = Buffer.from(blob);
    bad[bad.length - 1] = (bad[bad.length - 1] ?? 0) ^ 1;
    expect(() => decryptField(bad, key, "passengers:abc:passport_number")).toThrow();
  });
  it("blind index is deterministic and case/space-insensitive, different per key", () => {
    const k2 = randomBytes(32);
    expect(blindIndexEquals(blindIndex("x1234567 ", key), blindIndex("X1234567", key))).toBe(true);
    expect(blindIndexEquals(blindIndex("X1234567", key), blindIndex("X1234567", k2))).toBe(false);
  });
  it("object keys never contain the original file name", () => {
    const k = passportObjectKey("JOHN_SMITH_X1234567.jpg", key, new Date("2026-03-15T00:00:00Z"));
    expect(k).toMatch(/^pp\/2026\/03\/[0-9a-f]{40}\.enc$/);
    expect(k).not.toMatch(/JOHN|SMITH|X1234567/i);
  });
});
