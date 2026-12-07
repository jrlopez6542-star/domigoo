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
    throw new Error(
      "Use la imagen del arnes de laboratorio ya validada antes de ejecutar esta prueba.",
    );
  }
  const rebuildFromSource = false; // compilación deshabilitada: usar la imagen ya validada
  if (rebuildFromSource) {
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
      ...[
        "admin/admin.controller.ts",
        "admin/admin.repository.ts",
        "orders/offers.repository.ts",
        "orders/journey.repository.ts",
        "notifications/order-push.ts",
        "notifications/outbox.repository.ts",
        "notifications/push-sender.port.ts",
        "notifications/devices.controller.ts",
      ].flatMap((f) => [
        "--mount",
        "type=bind,source=" +
          fileURLToPath(new URL("apps/api/src/" + f, new URL("../../../", import.meta.url))) +
          ",target=/src/apps/api/src/" +
          f +
          ",readonly",
      ]),
      buildImage,
      "node",
      "-e",
      'const fs=require("node:fs");const cp=require("node:child_process");const p="/src/apps/api/test/flujo-completo.e2e-spec.ts";const u=new URL(process.env.DATABASE_URL);if(u.protocol!=="postgresql:"||!/^domigoo-load-[0-9a-f]{12}-db$/.test(u.hostname)||u.pathname!=="/domigoo_lenovo_load"||process.env.DOMIGOO_LENOVO_LOAD_SCOPE!=="sandbox-docker-network")throw Error("fuera del laboratorio");const s=fs.readFileSync(p,"utf8");const m="      // 12. GET /v1/orders/:id/events y tracking reflejan todos los estados en orden";if(s.split(m).length!==2||s.split("await app.init();").length!==2)throw Error("ancla");fs.writeFileSync(p,s.replace("await app.init();",\'await app.listen(0, "127.0.0.1");\').replace(m,"      const n = await pool.query<{ template: string; n: number }>(\\n        \\"SELECT template, count(*)::int AS n FROM notification_outbox WHERE payload->>\'orderId\' = $1 GROUP BY template\\", [orderId],\\n      );\\n      const notices = Object.fromEntries(n.rows.map(row => [row.template, row.n]));\\n      expect(notices[\\"ORDER_ASSIGNED\\"]).toBe(2);\\n      expect(notices[\\"ORDER_STATUS\\"]).toBeGreaterThanOrEqual(1);\\n      expect(notices[\\"ORDER_PICKED_UP\\"]).toBe(1);\\n      expect(notices[\\"ORDER_DELIVERED\\"]).toBe(1);\\n      const history = await request(server()).get(\\"/v1/devices/notifications/recent\\").set(\\"Cookie\\", ownerCookie).expect(200);\\n      expect(JSON.stringify(history.body)).toContain(\\"ORDER_DELIVERED\\");\\n      expect(JSON.stringify(history.body)).not.toContain(\\"payload\\");\\n      const other = await request(server()).get(\\"/v1/devices/notifications/recent\\").set(\\"Authorization\\", \\"Bearer \\" + otherCourierToken).expect(200);\\n      expect(JSON.stringify(other.body)).not.toContain(\\"ORDER_DELIVERED\\");\\n      await request(server()).get(\\"/v1/devices/notifications/recent\\").expect(401);\\n      const status = await request(server()).get(\\"/v1/admin/system-status\\").set(\\"Authorization\\", \\"Bearer \\" + setupSuperadmin).expect(200);\\n      expect(JSON.stringify(status.body)).not.toContain(\\"postgresql\\");\\n      await request(server()).get(\\"/v1/admin/system-status\\").set(\\"Cookie\\", ownerCookie).expect(403);\\n"+m));function run(args){const x=cp.spawnSync("pnpm",args,{cwd:"/src",stdio:"inherit",timeout:180000});return x.status??1}process.exit(run(["--filter","@domigoo/api","typecheck"])||run(["--filter","@domigoo/api","test","--testPathPatterns=flujo-completo.e2e-spec","--testNamePattern=ejecuta los 12 pasos"]));',
    ],
    { timeout: 240000 },
  );
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
} finally {
  cleanup();
}
