import { spawn } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";

// This uses an unpublished child within the same container; never expose its port.
const port = 19081;
const base = `http://127.0.0.1:${port}`;
const controller = new AbortController();
const child = spawn(process.execPath, ["/app/apps/api/dist/maintenance/cloud-run-main.js"], {
  stdio: "inherit",
  env: { ...process.env, PORT: String(port), DOMIGOO_EXTERNAL_CLOCKS: "1" },
});
let stopping = false;
let childFailure = false;

function stop() {
  if (stopping) return;
  stopping = true;
  controller.abort();
  child.kill("SIGTERM");
  const force = setTimeout(() => child.kill("SIGKILL"), 20_000);
  force.unref();
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, stop);
}
child.once("error", () => {
  childFailure = true;
  stop();
});
child.once("exit", () => {
  if (!stopping) childFailure = true;
  stop();
});

async function invoke(path, method, timeout) {
  try {
    const response = await fetch(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(timeout)]),
    });
    const text = await response.text();
    return response.ok && JSON.parse(text)?.ok === true;
  } catch {
    return false;
  }
}

async function run() {
  // Preserve the existing dispatch/outbox/subscription minute cadence. Each HTTP call
  // takes the product's PostgreSQL transaction advisory lock, including across replicas.
  // A Cloud Run worker uses the same lock; a legacy process-local Vercel clock does not.
  for (let i = 0; i < 45 && !stopping; i++) {
    if (await invoke("/health", "GET", 1000)) break;
    if (i === 44) throw new Error("clock-start");
    await sleep(1000, null, { signal: controller.signal });
  }
  let lastMaintenanceDay = "";
  while (!stopping) {
    const tickStarted = Date.now();
    if (!(await invoke("/tick", "POST", 40_000)) && !stopping)
      console.error("DOMIGOO: reloj local sin confirmación; se reintentará");
    if (stopping) break;
    const utc = new Date();
    const date = utc.toISOString().slice(0, 10);
    if (utc.getUTCHours() >= 3 && date !== lastMaintenanceDay) {
      if (await invoke("/maintenance", "POST", 40_000)) lastMaintenanceDay = date;
      else if (!stopping) console.error("DOMIGOO: mantenimiento diario local pendiente");
    }
    // A reset can repeat idempotent maintenance once without introducing another writer.
    if (!stopping)
      await sleep(Math.max(2_000, 60_000 - (Date.now() - tickStarted)), null, {
        signal: controller.signal,
      });
  }
}
try {
  await run();
} catch {
  if (!stopping) {
    childFailure = true;
    console.error("DOMIGOO: el reloj local no pudo arrancar");
    stop();
  }
}
if (childFailure) process.exitCode = 1;
