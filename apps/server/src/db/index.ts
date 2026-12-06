import { SQL } from "bun";
import { drizzle } from "drizzle-orm/bun-sql";
import * as schema from "./schema";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set");

// Supabase session pooler (port 5432). Schema changes come from supabase/migrations.
export const client = new SQL(url, { max: Number(process.env.DB_POOL ?? 10) });
export const db = drizzle({ client, schema });
export type DB = typeof db;
export type Tx = Parameters<Parameters<DB["transaction"]>[0]>[0];
/** Either the pool or an open transaction. */
export type Q = DB | Tx;
export { schema };
