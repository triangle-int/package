// Test database: a throwaway Postgres with a stub of Supabase's auth schema,
// migrated from supabase/migrations. Set TEST_DATABASE_URL to point elsewhere.
import { SQL } from "bun";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const admin = process.env.TEST_ADMIN_URL ?? "postgres://postgres@localhost:5433/postgres";
const name = "package_test";
const url = process.env.TEST_DATABASE_URL ?? admin.replace(/\/[^/]*$/, `/${name}`);

process.env.DATABASE_URL = url;
process.env.SUPABASE_URL ??= "http://localhost:54321";
process.env.JOBS = "off";

export async function resetDatabase() {
  const root = new SQL(admin);
  await root.unsafe(`drop database if exists ${name} with (force)`);
  await root.unsafe(`create database ${name}`);
  await root.close();
  const db = new SQL(url);
  await db.unsafe(`
    create schema auth;
    create schema extensions;
    create table auth.users (id uuid primary key, email text);
    create role anon; create role authenticated; create role service_role;
  `).catch(async () => {
    // Roles are cluster-wide and survive the drop.
    await db.unsafe(`create schema if not exists auth; create table if not exists auth.users (id uuid primary key, email text);`);
  });
  const dir = join(import.meta.dir, "../../../supabase/migrations");
  for (const f of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    for (const stmt of readFileSync(join(dir, f), "utf8").split("--> statement-breakpoint")) {
      if (stmt.trim()) await db.unsafe(stmt);
    }
  }
  await db.close();
}

export async function makeUser(id = crypto.randomUUID()) {
  const db = new SQL(url);
  await db`insert into auth.users (id) values (${id})`;
  await db.close();
  return id;
}
