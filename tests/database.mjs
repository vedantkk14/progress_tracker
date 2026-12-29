// Runs every SQL suite in its own throwaway database, side by side.
import { readdirSync } from "node:fs";
import { createDatabase, dropDatabases, migrate, psql } from "./support.mjs";

const suites = readdirSync("supabase/tests")
  .filter((f) => f.endsWith(".sql") && f !== "local_setup.sql")
  .map((f) => f.slice(0, -4));
let failed = 0;
try {
  const count = await migrate(await createDatabase("base"));
  console.log(`${count} migrations applied`);
  const databases = [];
  for (const suite of suites)
    databases.push([suite, await createDatabase(suite, "base")]);
  await Promise.all(
    databases.map(async ([suite, database]) => {
      try {
        await psql(database, "-f", `supabase/tests/${suite}.sql`);
        console.log("pass " + suite);
      } catch (error) {
        failed++;
        console.error(`FAIL ${suite}\n${error.stderr || error.message}`);
      }
    }),
  );
} catch (error) {
  failed++;
  console.error(error.stderr || error.message);
} finally {
  await dropDatabases();
}
process.exitCode = failed ? 1 : 0;
