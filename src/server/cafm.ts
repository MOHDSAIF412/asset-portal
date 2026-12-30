import "server-only";
import { AppError } from "./errors";

/**
 * Reads work orders from the CAFM's JSON API. Two calls only, sign in and list: nothing here can change
 * anything in the CAFM.
 */
export type CafmConfig = { url: string; company: string; username: string; password: string };

const TIMEOUT_MS = 30_000;
const PAGE = 500;
const MAX_PAGES = 200;
const VARS = ["CAFM_API_URL", "CAFM_COMPANY_ID", "CAFM_USERNAME", "CAFM_PASSWORD"] as const;

export const cafmError = (m: string) => new AppError(m, 502, "cafm_unavailable");

/** Ready to read, or the reason it is not. The company is required: a login can see other companies' calls. */
export function cafmSetup(env: Record<string, string | undefined> = process.env): { config: CafmConfig } | { off: string } {
  const missing = VARS.filter((k) => !env[k]?.trim());
  if (missing.length) return { off: `Not connected. Set ${missing.join(", ")} in the server's .env file and restart.` };
  if (env.PORTAL_ONLINE === "true" && env.CAFM_ALLOW_ONLINE !== "true") return { off: "This portal is on the internet, so reading the CAFM is blocked. CAFM_ALLOW_ONLINE=true lifts that." };
  let url: URL;
  try {
    url = new URL(env.CAFM_API_URL!.trim());
  } catch {
    return { off: "CAFM_API_URL is not a web address." };
  }
  // The password travels in the request, so plain http is only for a test server on this machine.
  if (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) return { off: "CAFM_API_URL must start with https://." };
  return { config: { url: url.href.replace(/\/+$/, ""), company: env.CAFM_COMPANY_ID!.trim(), username: env.CAFM_USERNAME!.trim(), password: env.CAFM_PASSWORD! } };
}

async function post(cfg: CafmConfig, path: string, body: unknown, token?: string) {
  let res: Response;
  try {
    res = await fetch(cfg.url + path, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
      redirect: "error",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw cafmError("The CAFM did not answer. Try again later.");
  }
  const json = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { status: res.status, ok: res.ok, json };
}

/** Every work order of the company that started in [from, to), as the CAFM sends them. */
export async function fetchWorkOrders(cfg: CafmConfig, from: Date, to: Date): Promise<unknown[]> {
  const login = await post(cfg, "/auth/login", { username: cfg.username, password: cfg.password });
  const token = (login.json?.data as { accessToken?: unknown } | undefined)?.accessToken;
  if (!login.ok || typeof token !== "string") throw cafmError(login.status >= 500 ? `The CAFM is not working right now (${login.status}).` : "The CAFM refused the login. Check CAFM_USERNAME and CAFM_PASSWORD.");
  const out: unknown[] = [];
  for (let page = 0; ; page++) {
    if (page >= MAX_PAGES) throw cafmError("The CAFM returned more calls than expected, so nothing was saved.");
    const r = await post(
      cfg,
      "/work-order/list",
      { total: "true", limit: String(PAGE), skip: String(out.length), full: "true", startDate: { gte: from.toISOString(), lt: to.toISOString() }, namespace: cfg.company },
      token,
    );
    const total = Number(r.json?.totalRecords ?? 0);
    const rows = r.json?.data;
    if (!r.ok || !Array.isArray(rows) || !Number.isFinite(total)) throw cafmError(`The CAFM did not return the calls (${r.status}).`);
    out.push(...rows);
    if (out.length >= total) return out;
    // A short read must not pass for a full one.
    if (!rows.length) throw cafmError(`The CAFM stopped after ${out.length} of ${total} work orders, so nothing was saved.`);
  }
}
