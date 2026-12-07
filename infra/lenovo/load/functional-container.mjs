import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
import { peakModel } from "./public-load.mjs";
import { assertLocalDocker } from "./docker-local.mjs";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const buildImage = "domigoo-lenovo-load:fixture-local";
const postgisImage =
  "postgis/postgis:17-3.5@sha256:01a6a70e41e6c4467c8f55f6063555ed72db2d6662cd0d571040d42eadaeb6f6";
const state = { network: undefined, db: undefined, runner: undefined };
const name = "domigoo-load-" + randomBytes(6).toString("hex");
const marker = "com.domigoo.lenovo.scope=isolated-load";
const syntheticDb = "domigoo_lenovo_load";

function docker(args, { quiet = false, checked = true, timeout = 120000 } = {}) {
  const r = spawnSync("docker", args, {
    cwd: repo,
    encoding: "utf8",
    stdio: quiet ? "pipe" : "inherit",
    timeout,
  });
  if (checked && (r.error || r.status !== 0)) {
    throw new Error(
      `Docker ${args[0]} no se completó: ${r.error?.code ?? r.status ?? "sin estado"}.`,
    );
  }
  return r;
}
function cleanup() {
  if (state.runner) docker(["rm", "-f", state.runner], { quiet: true, checked: false });
  if (state.db) docker(["rm", "-f", state.db], { quiet: true, checked: false });
  if (state.network) docker(["network", "rm", state.network], { quiet: true, checked: false });
}
process.once("SIGINT", () => {
  cleanup();
  process.exit(130);
});
process.once("SIGTERM", () => {
  cleanup();
  process.exit(143);
});

try {
  const suffix = process.argv.slice(2);
  const orders = suffix.filter((s) => s !== "--build");
  if (orders.length > 1 || suffix.length > 2 || !["30", "100", "300"].includes(orders[0] ?? "30")) {
    throw new Error("Uso: node functional-container.mjs [30|100|300] [--build]");
  }
  const count = Number(orders[0] ?? "30");
  const model = peakModel(count);
  assertLocalDocker();
  docker(["info"], { quiet: true });
  if (suffix.includes("--build")) {
    // La compilación solo descarga dependencias/imágenes públicas, sin publicar nada ni pasar secretos.
    docker(
      [
        "buildx",
        "build",
        "--platform",
        "linux/amd64",
        "--load",
        "-f",
        "infra/cloud-run/Dockerfile",
        "--target",
        "api-migrate",
        "-t",
        buildImage,
        ".",
      ],
      { timeout: 1200000 },
    );
    docker(["pull", "--platform", "linux/amd64", postgisImage], { timeout: 300000 });
  }
  docker(["image", "inspect", buildImage, postgisImage], { quiet: true });
  docker(["network", "create", "--internal", "--label", marker, name], { quiet: true });
  state.network = name;
  const db = `${name}-db`;
  docker(
    [
      "run",
      "-d",
      "--pull",
      "never",
      "--name",
      db,
      "--network",
      name,
      "--label",
      marker,
      "--cpus",
      "1",
      "--memory",
      "768m",
      "-e",
      "POSTGRES_USER=domigoo_test",
      "-e",
      "POSTGRES_PASSWORD=lenovo-fixture-only",
      "-e",
      `POSTGRES_DB=${syntheticDb}`,
      "--tmpfs",
      "/var/lib/postgresql/data:rw,size=768m",
      postgisImage,
    ],
    { quiet: true },
  );
  state.db = db;
  let ready = false;
  for (let i = 0; i < 60; i += 1) {
    const check = docker(
      [
        "exec",
        "-e",
        "PGPASSWORD=lenovo-fixture-only",
        db,
        "psql",
        "-h",
        "127.0.0.1",
        "-U",
        "domigoo_test",
        "-d",
        syntheticDb,
        "-tAc",
        "SELECT postgis_version()",
      ],
      { quiet: true, checked: false, timeout: 5000 },
    );
    if (check.status === 0 && /^[0-9]+\.[0-9]+/.test(check.stdout.trim())) {
      ready = true;
      break;
    }
    await sleep(1000);
  }
  if (!ready)
    throw new Error(
      "PostGIS efímero no estuvo listo; no se ejecutó ninguna prueba contra otra base.",
    );
  const runner = `${name}-runner`;
  state.runner = runner;
  const dbUrl = `postgresql://domigoo_test:lenovo-fixture-only@${db}:5432/${syntheticDb}`;
  console.log(
    JSON.stringify({
      label: "Prueba de flujo sintético; el volumen diario no fue ejecutado",
      profile: model,
    }),
  );
  docker(
    [
      "run",
      "--rm",
      "--pull",
      "never",
      "--name",
      runner,
      "--network",
      name,
      "--label",
      marker,
      "--cpus",
      "1.5",
      "--memory",
      "1024m",
      "-e",
      `DATABASE_URL=${dbUrl}`,
      "-e",
      "DOMIGOO_LENOVO_LOAD_SCOPE=sandbox-docker-network",
      "-e",
      "NODE_ENV=test",
      "-e",
      "RESEND_ENABLED=false",
      buildImage,
      "node",
      "infra/lenovo/load/scenario-fixture.mjs",
      String(count),
    ],
    { timeout: 240000 },
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
