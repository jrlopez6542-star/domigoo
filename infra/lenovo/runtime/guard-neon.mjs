import { assertPreviewDatabaseAuthorized } from "/app/apps/api/dist/config/preview-db-guard.js";

function assertTarget(env, mode) {
  const endpoint = /^ep-[a-z0-9]+(?:-[a-z0-9]+)*$/;
  const chosen = String(env.DOMIGOO_NEON_ENDPOINT ?? "");
  const excluded = String(env.DOMIGOO_NEON_EXCLUDED_ENDPOINTS ?? "").split(",");
  if (
    env.DOMIGOO_NEON_MODE !== "AUTORIZADO_SOLO_PREVIEW" ||
    !endpoint.test(chosen) ||
    chosen.endsWith("-pooler") ||
    !excluded.length ||
    excluded.some((entry) => !endpoint.test(entry) || entry.endsWith("-pooler") || entry === chosen)
  ) {
    throw new Error("neon-scope");
  }
  // Uses the existing Preview parser, including complete host validation and prohibition
  // of connection options that can route around the allowed endpoint.
  assertPreviewDatabaseAuthorized({
    VERCEL_ENV: "preview",
    DATABASE_URL: env.DATABASE_URL,
    PREVIEW_DB_ALLOWED_ENDPOINTS: chosen,
    PREVIEW_DB_FORBIDDEN_ENDPOINTS: excluded.join(","),
    PREVIEW_DB_EXPECTED_NAME: env.DOMIGOO_NEON_DATABASE,
  });
  const tls = new URL(env.DATABASE_URL).searchParams;
  if (
    tls.get("sslmode") !== "verify-full" &&
    !(tls.get("sslmode") === "require" && tls.get("channel_binding") === "require")
  )
    throw new Error("neon-tls");

  if (
    mode === "worker" &&
    (env.DOMIGOO_NEON_WORKER_ENABLE !== "CONFIRMADO_RELOJ_ANTERIOR_DETENIDO" ||
      env.DOMIGOO_NEON_PUSH_MODE !== "FCM_VERIFICADO" ||
      env.FCM_ENABLED !== "true" ||
      !env.FCM_PROJECT_ID?.trim() ||
      env.FCM_SERVICE_ACCOUNT_FILE !== "/run/secrets/domigoo_fcm_service_account")
  ) {
    // A recording sender on a real DB may mark unsent push notifications as SENT.
    // Do not start a scheduler against Neon unless the real channel is verified.
    throw new Error("neon-worker-scope");
  }
}

try {
  const mode = process.argv[2];
  if (mode !== "api" && mode !== "worker") throw new Error("neon-mode");
  assertTarget(process.env, mode);
  if (mode === "api") await import("/app/apps/api/dist/main.js");
  else await import("./clock-supervisor.mjs");
} catch {
  // Never dump DATABASE_URL, a stack containing a URI, secrets, or provider details.
  console.error(
    "DOMIGOO: perfil Neon no autorizado. Verifica el destino exclusivo de Preview, TLS y, para el reloj, la autorización de escritor único y FCM efectivo.",
  );
  process.exitCode = 1;
}
