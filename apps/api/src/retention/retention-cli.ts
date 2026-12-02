// Uso (solo bases locales de prueba):
//   pnpm --filter @domigoo/api retention:dry-run
//   pnpm --filter @domigoo/api retention:dry-run -- --execute --confirm-database=<base_local>
// Imprime un informe JSON con conteos por categoría; nunca imprime filas ni la URL.
import { Pool } from "pg";
import { assertRetentionTargetAllowed, parseRetentionCliArgs } from "./retention-guard.js";
import { runRetentionPurge } from "./retention-purge.js";

let args;
try {
  args = parseRetentionCliArgs(process.argv.slice(2).filter((a) => a !== "--"));
  assertRetentionTargetAllowed(process.env, args);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : "RETENTION_GUARD: error"}\n`);
  process.exit(1);
}

const pool = new Pool({ connectionString: process.env["DATABASE_URL"] });
try {
  const result = await runRetentionPurge(pool, {
    mode: args.mode,
    allowDestructive: args.mode === "execute",
  });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
} catch (error) {
  process.stderr.write(`RETENTION: ${error instanceof Error ? error.message : "error"}\n`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
