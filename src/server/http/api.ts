import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/server/db";
import { loadActor, type Actor } from "@/server/actor";
import { validateSession } from "@/server/auth/core";
import { toAppError, unauthorized, forbidden } from "@/server/errors";
import { SESSION_COOKIE } from "@/server/request";
import { authenticateApiKey, hasKeyHeader, keyFromHeaders } from "@/server/services/api-keys";

type Ctx<P> = { params: Promise<P> };

/**
 * Wrapper for /api route handlers. Authenticates with an API key (`Authorization: Bearer ap_…` or
 * `X-API-Key`) or, for the browser, the session cookie. Cookie-authenticated writes must come from the
 * same origin (CSRF); key-authenticated calls carry no ambient credentials so need no such check, but a
 * read-only key can only read. Errors come back as JSON with the right status code.
 */
export function api<P = Record<string, string>>(handler: (req: NextRequest, actor: Actor, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      const reading = ["GET", "HEAD"].includes(req.method);
      let actor: Actor | null = null;
      if (hasKeyHeader(req.headers)) {
        const k = await authenticateApiKey(db, keyFromHeaders(req.headers), ipOf(req));
        if (!k) throw unauthorized("Invalid, expired or revoked API key");
        if (k.key.readOnly && !reading) throw forbidden("This API key is read-only");
        actor = k.actor;
      } else {
        if (!reading) {
          const origin = req.headers.get("origin");
          const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
          if (!origin || new URL(origin).host !== host) throw forbidden("Cross-site request blocked");
        }
        const s = await validateSession(db, req.cookies.get(SESSION_COOKIE)?.value);
        actor = s ? await loadActor(db, s.user.id) : null;
      }
      if (!actor) throw unauthorized();
      if (actor.mustChangePassword) throw forbidden("Change your password before using the API");
      const result = await handler(req, actor, await ctx.params);
      if (result instanceof Response) return result;
      return NextResponse.json({ data: result });
    } catch (e) {
      const err = toAppError(e);
      if (err.status >= 500) console.error(e);
      return NextResponse.json({ error: { code: err.code, message: err.message, fields: err.fieldErrors } }, { status: err.status });
    }
  };
}

export const ipOf = (req: NextRequest) => req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || null;
