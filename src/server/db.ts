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

export const db: DB = globalForDb.__portalDb ?? (globalForDb.__portalDb = create());

export async function closeDb() {
  await globalForDb.__portalPool?.end();
  globalForDb.__portalPool = undefined;
  globalForDb.__portalDb = undefined;
}
