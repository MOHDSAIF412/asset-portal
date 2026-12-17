/**
 * Plain-language checks for the settings people most often get wrong on first install.
 * Used by migrate and seed so a bad .env fails in seconds with a fix, not a stack trace.
 */
import { passwordProblem } from "../src/server/auth/password";

export function fail(title: string, lines: string[]): never {
  const body = [`\n✖ ${title}`, ...lines.map((l) => `  ${l}`), ""].join("\n");
  console.error(body);
  process.exit(1);
}

export function checkSeedEnv(env = process.env) {
  const pw = env.SEED_ADMIN_PASSWORD;
  if (!pw) return;
  const problem = passwordProblem(pw);
  if (problem)
    fail("SEED_ADMIN_PASSWORD in .env is not accepted", [
      `${problem}.`,
      "Rules: at least 10 characters, with at least one letter and one number.",
      "Fix .env, then run:  docker compose up -d --build",
      "Nothing was created yet, so you do not need to reset the database.",
    ]);
}

/** Turns common PostgreSQL connection failures into a sentence and a fix. */
export function explainDbError(e: unknown): never {
  const err = e as { code?: string; message?: string; cause?: { code?: string } };
  const code = err?.code ?? err?.cause?.code;
  if (code === "28P01")
    fail("The database rejected the password (PostgreSQL error 28P01)", [
      "PostgreSQL only reads POSTGRES_PASSWORD the first time it creates its data volume.",
      "If you changed POSTGRES_PASSWORD in .env after the first start, the database still has the old one.",
      "Fix one of two ways:",
      "  1. Put the original POSTGRES_PASSWORD back in .env, then: docker compose up -d",
      "  2. Start over with an EMPTY database (deletes all portal data):",
      "       docker compose down -v   then   docker compose up -d --build",
    ]);
  if (code === "ECONNREFUSED" || code === "ENOTFOUND" || code === "EAI_AGAIN")
    fail("Cannot reach the database", ["Check DATABASE_URL (host and port) and that PostgreSQL is running.", String(err?.message ?? "")]);
  if (code === "3D000") fail("The database named in DATABASE_URL does not exist", ["Create it, or fix the name in DATABASE_URL.", String(err?.message ?? "")]);
  console.error(e);
  process.exit(1);
}
