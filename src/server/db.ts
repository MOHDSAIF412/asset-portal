import "server-only";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "@/db/schema";

export type DB = NodePgDatabase<typeof schema>;
/** A transaction handle. Services accept either, so callers can compose them in one transaction. */
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
export type DbOrTx = DB | Tx;

const globalForDb = globalThis as unknown as { __portalPool?: Pool; __portalDb?: DB };

function create(): DB {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL is not set");
  const pool = globalForDb.__portalPool ?? new Pool({ connectionString: url, max: 10 });
  globalForDb.__portalPool = pool;
  return drizzle(pool, { schema });
}

function getDb(): DB {
  return globalForDb.__portalDb ?? (globalForDb.__portalDb = create());
}

/** Connects on first use, so `next build` can run without a database. */
export const db: DB = new Proxy({} as DB, {
  get(_t, prop) {
    const real = getDb();
    const v = Reflect.get(real, prop, real);
    return typeof v === "function" ? v.bind(real) : v;
  },
});

export async function closeDb() {
  await globalForDb.__portalPool?.end();
  globalForDb.__portalPool = undefined;
  globalForDb.__portalDb = undefined;
}
