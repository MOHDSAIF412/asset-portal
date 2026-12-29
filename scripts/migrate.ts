import "dotenv/config";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { checkOnlineEnv, checkSeedEnv, explainDbError, fail } from "./preflight";

export async function runMigrations(url: string) {
  const pool = new Pool({ connectionString: url, max: 1 });
  try {
    await migrate(drizzle(pool), { migrationsFolder: "./drizzle" });
  } finally {
    await pool.end();
  }
}

if (process.argv[1]?.endsWith("migrate.ts")) {
  const url = process.env.DATABASE_URL;
  if (!url) fail("DATABASE_URL is not set", ["Copy .env.example to .env and fill it in."]);
  // Check the seed settings before touching the database, so a bad admin password fails here.
  checkSeedEnv();
  checkOnlineEnv();
  runMigrations(url)
    .then(() => console.log("Migrations applied"))
    .catch(explainDbError);
}
