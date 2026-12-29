import { describe, expect, it } from "vitest";
import { IP_WINDOW_MINUTES, LoginThrottle, MAX_FAILURES_PER_IP } from "@/server/auth/throttle";
import { onlineProblems } from "../../scripts/preflight";

describe("sign-in limit per network address", () => {
  const fill = (t: LoginThrottle, ip: string, now: number) => {
    for (let i = 0; i < MAX_FAILURES_PER_IP; i++) expect(t.take(ip, now)).toBe(true);
  };
  it("refuses after the limit, for that address only, until the window ends", () => {
    const t = new LoginThrottle();
    fill(t, "203.0.113.5", 0);
    expect(t.take("203.0.113.5", 1000)).toBe(false);
    expect(t.take("203.0.113.6", 1000)).toBe(true);
    expect(t.take("203.0.113.5", IP_WINDOW_MINUTES * 60000)).toBe(true);
  });
  it("does not count correct sign-ins, so a busy site never locks itself out", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < MAX_FAILURES_PER_IP * 5; i++) {
      expect(t.take("203.0.113.5", 0)).toBe(true);
      t.refund("203.0.113.5");
    }
  });
  it("lets requests with no known address through (direct local use)", () => {
    const t = new LoginThrottle();
    for (let i = 0; i < MAX_FAILURES_PER_IP * 2; i++) expect(t.take(null, 0)).toBe(true);
  });
});

describe("online settings check", () => {
  const good = { PORTAL_ONLINE: "true", PORTAL_DOMAIN: "portal.example.com", APP_URL: "https://portal.example.com", COOKIE_SECURE: "true", APP_SECRET: "x".repeat(32) };
  it("accepts a complete setup and ignores local installs", () => {
    expect(onlineProblems(good)).toEqual([]);
    expect(onlineProblems({ APP_URL: "http://localhost:3000" })).toEqual([]);
  });
  it.each([
    ["PORTAL_DOMAIN", "https://portal.example.com"],
    ["APP_SECRET", "short"],
    ["COOKIE_SECURE", "false"],
    ["APP_URL", "http://portal.example.com"],
    ["SEED_DEMO_DATA", "true"],
  ])("refuses a bad %s", (key, value) => {
    const p = onlineProblems({ ...good, [key]: value });
    expect(p).toHaveLength(1);
    expect(p[0]).toContain(key);
  });
});
