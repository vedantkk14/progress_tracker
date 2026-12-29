// Throwaway databases for the automated checks.
// Uses the standard PGHOST, PGPORT, PGUSER and PGPASSWORD settings. Never point this at Supabase.
import { execFile } from "node:child_process";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const env = {
  ...process.env,
  PGCLIENTENCODING: "UTF8",
  PGOPTIONS: "-c client_min_messages=warning",
};
if (/supabase\.(co|com)/.test(env.PGHOST ?? ""))
  throw new Error("These checks need a local PostgreSQL server.");
export const psql = async (database, ...args) =>
  (
    await run(
      "psql",
      ["-qXAt", "-v", "ON_ERROR_STOP=1", "-d", database, ...args],
      { env, maxBuffer: 1e8 },
    )
  ).stdout.trim();

/** The same data-only backup and restore that DEPLOYMENT.md describes. */
export async function copyData(source, target) {
  const folder = mkdtempSync(join(tmpdir(), "worksync-backup-"));
  const file = join(folder, "data.sql");
  try {
    await run(
      "pg_dump",
      ["--data-only", "-T", "storage.buckets", "-f", file, source],
      { env, maxBuffer: 1e8 },
    );
    await psql(
      target,
      "--single-transaction",
      "-c",
      "set session_replication_role = replica",
      "-f",
      file,
    );
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

const prefix = `worksync_test_${process.pid}_`;
const created = [];
export async function createDatabase(name, template) {
  const database = prefix + name;
  await psql(
    "postgres",
    "-c",
    `create database ${database}` +
      (template ? ` template ${prefix}${template}` : ""),
  );
  created.push(database);
  return database;
}
export async function migrate(database) {
  await psql(database, "-f", "supabase/tests/local_setup.sql");
  const files = readdirSync("supabase/migrations").sort();
  for (const file of files)
    await psql(database, "-f", "supabase/migrations/" + file);
  return files.length;
}
export async function dropDatabases() {
  for (const database of created.splice(0))
    await psql("postgres", "-c", `drop database ${database} with (force)`);
}
