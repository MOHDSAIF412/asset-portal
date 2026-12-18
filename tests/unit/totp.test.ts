import { describe, it, expect } from "vitest";
import { base32Decode, base32Encode, totpAt, verifyTotp, stepAt } from "@/lib/totp";

// RFC 6238 appendix B, SHA-1 secret "12345678901234567890"; 8-digit values truncated to the last 6.
const SECRET = base32Encode(Buffer.from("12345678901234567890"));

describe("TOTP", () => {
  it("round-trips base32", () => {
    expect(base32Decode(SECRET).toString()).toBe("12345678901234567890");
    expect(SECRET).toBe("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
  });
  it("matches the RFC 6238 test vectors", () => {
    expect(totpAt(SECRET, stepAt(59_000))).toBe("287082");
    expect(totpAt(SECRET, stepAt(1_111_111_109_000))).toBe("081804");
    expect(totpAt(SECRET, stepAt(1_234_567_890_000))).toBe("005924");
    expect(totpAt(SECRET, stepAt(2_000_000_000_000))).toBe("279037");
  });
  it("accepts one step of drift, refuses replays and junk", () => {
    const t = 1_234_567_890_000;
    const s = stepAt(t);
    expect(verifyTotp(SECRET, totpAt(SECRET, s - 1), t)).toBe(s - 1);
    expect(verifyTotp(SECRET, totpAt(SECRET, s + 1), t)).toBe(s + 1);
    expect(verifyTotp(SECRET, totpAt(SECRET, s - 2), t)).toBeNull();
    expect(verifyTotp(SECRET, totpAt(SECRET, s), t, s)).toBeNull();
    expect(verifyTotp(SECRET, "12345", t)).toBeNull();
    expect(verifyTotp(SECRET, "abcdef", t)).toBeNull();
  });
});
