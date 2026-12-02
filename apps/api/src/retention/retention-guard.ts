// ORDEN 046 (L4-C): guard del comando de retención. Regla: nunca contra producción.
// - Se niega a correr en cualquier entorno de Vercel (VERCEL o VERCEL_ENV definidos) o con
//   NODE_ENV=production.
// - Solo acepta DATABASE_URL hacia un host local (127.0.0.1, localhost o ::1), validado con
//   el mismo parser estricto del guard de Preview (rechaza varios hosts, sockets y
//   parámetros que cambian el destino).
// - El modo destructivo exige `--execute` y `--confirm-database=<nombre exacto de la base>`.
// Los mensajes nunca incluyen la URL, el usuario ni la contraseña.
import { isLoopbackHost, parsePostgresTarget } from "../config/preview-db-guard.js";
import type { RetentionPurgeMode } from "./retention-purge.js";

export type RetentionCliArgs = {
  readonly mode: RetentionPurgeMode;
  readonly confirmDatabase: string | null;
};

export function parseRetentionCliArgs(argv: readonly string[]): RetentionCliArgs {
  let execute = false;
  let confirmDatabase: string | null = null;
  for (const arg of argv) {
    if (arg === "--execute") {
      execute = true;
    } else if (arg === "--dry-run") {
      // Valor por defecto; se acepta por claridad.
    } else if (arg.startsWith("--confirm-database=")) {
      confirmDatabase = arg.slice("--confirm-database=".length);
    } else {
      throw new Error(`RETENTION_GUARD: argumento no reconocido (${arg.split("=")[0] ?? ""})`);
    }
  }
  return { mode: execute ? "execute" : "dry-run", confirmDatabase };
}

export function assertRetentionTargetAllowed(
  env: NodeJS.ProcessEnv,
  args: RetentionCliArgs,
): { database: string } {
  if ((env["VERCEL"] ?? "").trim() !== "" || (env["VERCEL_ENV"] ?? "").trim() !== "") {
    throw new Error("RETENTION_GUARD: el comando no corre en entornos de Vercel");
  }
  if ((env["NODE_ENV"] ?? "").trim().toLowerCase() === "production") {
    throw new Error("RETENTION_GUARD: el comando no corre con NODE_ENV=production");
  }
  let target;
  try {
    target = parsePostgresTarget(env["DATABASE_URL"], "DATABASE_URL");
  } catch {
    throw new Error("RETENTION_GUARD: DATABASE_URL ausente o con formato no admitido");
  }
  if (!isLoopbackHost(target.host)) {
    throw new Error("RETENTION_GUARD: DATABASE_URL debe apuntar a una base local (loopback)");
  }
  if (args.mode === "execute") {
    if (args.confirmDatabase === null || args.confirmDatabase !== target.database) {
      throw new Error(
        "RETENTION_GUARD: el modo destructivo exige --confirm-database con el nombre exacto de la base",
      );
    }
  }
  return { database: target.database };
}
