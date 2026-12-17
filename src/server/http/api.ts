import "server-only";
import { NextResponse, type NextRequest } from "next/server";
import { db } from "@/server/db";
import { loadActor, type Actor } from "@/server/actor";
import { validateSession } from "@/server/auth/core";
import { toAppError, unauthorized, forbidden } from "@/server/errors";
import { SESSION_COOKIE } from "@/server/request";

type Ctx<P> = { params: Promise<P> };

/**
 * Wrapper for /api/v1 route handlers: authenticates from the session cookie, rejects cross-site
 * writes (Origin must match Host), and returns errors as JSON with the right status code.
 * External API keys arrive in Phase 5; until then the API serves signed-in browser sessions.
 */
export function api<P = Record<string, string>>(handler: (req: NextRequest, actor: Actor, params: P) => Promise<unknown>) {
  return async (req: NextRequest, ctx: Ctx<P>) => {
    try {
      if (!["GET", "HEAD"].includes(req.method)) {
        const origin = req.headers.get("origin");
        const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
        if (!origin || new URL(origin).host !== host) throw forbidden("Cross-site request blocked");
      }
      const s = await validateSession(db, req.cookies.get(SESSION_COOKIE)?.value);
      const actor = s ? await loadActor(db, s.user.id) : null;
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
