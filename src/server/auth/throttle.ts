/**
 * Limits failed sign-ins per network address. The per-account lockout (auth/core.ts) stops someone guessing
 * one person's password; this stops them trying a few common passwords against every account, and stops a
 * flood of attempts from using up the server's CPU on password hashing.
 *
 * Kept in memory: the portal runs as one web process, and a restart only resets the counters. The limit is
 * generous because everyone on a site's Wi-Fi, or on the same mobile network, can share one address.
 */
export const MAX_FAILURES_PER_IP = 30;
export const IP_WINDOW_MINUTES = 15;
const WINDOW_MS = IP_WINDOW_MINUTES * 60000;
const MAX_TRACKED = 10000;

export class LoginThrottle {
  private hits = new Map<string, { count: number; resetAt: number }>();

  /** Counts an attempt before the password is checked, so parallel requests can't slip past. False = refuse. */
  take(ip: string | null, now = Date.now()): boolean {
    if (!ip) return true;
    const cur = this.hits.get(ip);
    if (!cur || cur.resetAt <= now) {
      if (this.hits.size >= MAX_TRACKED) this.prune(now);
      this.hits.set(ip, { count: 1, resetAt: now + WINDOW_MS });
      return true;
    }
    if (cur.count >= MAX_FAILURES_PER_IP) return false;
    cur.count++;
    return true;
  }

  /** Gives the attempt back after a correct password: only failures count. */
  refund(ip: string | null) {
    const cur = ip ? this.hits.get(ip) : undefined;
    if (cur && cur.count > 0) cur.count--;
  }

  private prune(now: number) {
    for (const [ip, h] of this.hits) if (h.resetAt <= now) this.hits.delete(ip);
    // Still full of live entries: drop the oldest so memory stays bounded.
    for (const ip of this.hits.keys()) {
      if (this.hits.size < MAX_TRACKED) break;
      this.hits.delete(ip);
    }
  }
}

const g = globalThis as unknown as { __portalLoginThrottle?: LoginThrottle };
export const loginThrottle = (g.__portalLoginThrottle ??= new LoginThrottle());
