import http from "node:http";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { assertComposeLab } from "./docker-local.mjs";

const SCENARIOS = new Map([
  [30, { restaurants: 10, couriers: 15, connectedHours: 3, windowHours: 8 }],
  [100, { restaurants: 25, couriers: 30, connectedHours: 4, windowHours: 10 }],
  [300, { restaurants: 50, couriers: 60, connectedHours: 6, windowHours: 12 }],
]);

export function peakModel(orders) {
  const s = SCENARIOS.get(orders);
  if (!s) throw new Error("Elige 30, 100 o 300 pedidos/día.");
  const { restaurants, couriers, connectedHours, windowHours } = s;
  // Misma base diaria que infra/cloud-run/capacity-model.mjs. Las cifras no son mediciones.
  const offers = (couriers * connectedHours * 3600 * 0.7) / 10;
  const gps = (couriers * connectedHours * 3600) / 30;
  const restaurant =
    (restaurants * Math.min(windowHours, (orders / restaurants) * 0.5) * 3600) / 15;
  const tracking = (orders * 0.75 * 20 * 60) / 10;
  const trackedOpens = orders * 0.75;
  const orderActions = orders * 18;
  const auth = (restaurants + couriers) * 2;
  const admin = 80 + orders * 0.25;
  const api = offers + gps + restaurant + tracking + trackedOpens + orderActions + auth + admin;
  const webBff = (offers + gps) * 0.4 + restaurant + tracking + orderActions * 0.75 + auth * 0.7;
  const webPageOrAsset = trackedOpens * 10 + (restaurants + couriers) * 3 + orders * 2;
  const dashboard = admin * 1.15;
  const tick = windowHours * 60 + 1;
  const q = 3 / (3600 * windowHours); // escenario de pico de planificación, no observación real
  const peakRps = Object.fromEntries(
    Object.entries({
      offers,
      gps,
      restaurant,
      tracking,
      auth,
      orderActions,
      admin,
      tick,
      api,
      webBff,
      webPageOrAsset,
      dashboard,
    }).map(([k, n]) => [k, +(n * q).toFixed(3)]),
  );
  return {
    ordersPerDay: orders,
    ...s,
    peakFactor: 3,
    peakRps,
    peakAllHttpHops: +((api + webBff + webPageOrAsset + dashboard + tick) * q).toFixed(3),
    // Solo páginas anónimas: dar a cada perfil un mínimo de muestras y un techo de 5 rps.
    probeRps: Math.min(5, Math.max(1, Number((webPageOrAsset * q * 10).toFixed(2)))),
  };
}

export function loopbackOrigin(raw) {
  if (typeof raw !== "string" || !/^http:\/\/127\.0\.0\.1:\d{4,5}\/?$/.test(raw)) {
    throw new Error(
      "Solo se permite http://127.0.0.1:PUERTO, sin credenciales, rutas ni HTTPS remoto.",
    );
  }
  const u = new URL(raw);
  if (+u.port < 1024 || +u.port > 65535)
    throw new Error("Puerto local fuera del intervalo 1024–65535.");
  return +u.port;
}

const catalog = {
  name: "directorio-json",
  path: "/api/proxy/public/restaurants",
  type: "directory",
};
const routes = [
  { name: "inicio", path: "/", type: "html" },
  { name: "pedir", path: "/cliente/pedir", type: "html" },
  { name: "acceso", path: "/acceso?modo=login", type: "html" },
  { name: "inicio", path: "/", type: "html" },
  { name: "legal", path: "/privacidad", type: "html" },
  { name: "pedir", path: "/cliente/pedir", type: "html" },
  { name: "restaurante", path: "/restaurante", type: "html" },
  { name: "domiciliario", path: "/domiciliario", type: "html" },
];

function getLocal(port, route, agent) {
  return new Promise((resolve) => {
    const start = performance.now();
    let bytes = 0;
    let settled = false;
    const done = (status, failure = null) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ route: route.name, status, failure, bytes, elapsedMs: performance.now() - start });
    };
    // No proxy, cookies, credentials, redirect handling, or caller-provided routes.
    const req = http.request(
      { host: "127.0.0.1", family: 4, port, path: route.path, method: "GET", agent },
      (res) => {
        const status = res.statusCode || 0;
        const blocks = [];
        res.on("data", (chunk) => {
          bytes += chunk.length;
          if (bytes > 2 * 1024 * 1024) {
            done(status, "response_too_large");
            res.destroy();
          } else if (status === 200) {
            blocks.push(chunk);
          }
        });
        res.on("error", () => done(status, "response_error"));
        res.on("end", () => {
          // 3xx is recorded as a failure and never followed, even when Location is local.
          if (status !== 200)
            return done(status, status === 429 ? "rate_limited" : "unexpected_status");
          const body = Buffer.concat(blocks).toString("utf8");
          if (route.type === "directory") {
            try {
              if (!Array.isArray(JSON.parse(body).items))
                return done(status, "wrong_directory_shape");
            } catch {
              return done(status, "invalid_directory_json");
            }
          } else if (
            !res.headers["content-type"]?.includes("text/html") ||
            !body.includes("DOMIGOO Laboratorio Lenovo")
          ) {
            return done(status, "not_domigoo_html");
          }
          done(status);
        });
      },
    );
    const timeout = setTimeout(() => {
      done(0, "deadline");
      req.destroy();
    }, 5000);
    req.on("error", () => done(0, "transport_error"));
    req.end();
  });
}

const round = (value) => +value.toFixed(2);
function percentile(samples, q) {
  if (!samples.length) return null;
  const sorted = samples.slice().sort((a, b) => a - b);
  return round(sorted[Math.ceil(sorted.length * q) - 1]);
}
function summarize(samples) {
  const ms = samples.filter((r) => !r.failure).map((r) => r.elapsedMs);
  const statuses = {};
  const failures = {};
  for (const sample of samples) {
    statuses[sample.status] = (statuses[sample.status] || 0) + 1;
    if (sample.failure) failures[sample.failure] = (failures[sample.failure] || 0) + 1;
  }
  return {
    count: samples.length,
    successful: ms.length,
    statuses,
    failures,
    p50Ms: percentile(ms, 0.5),
    p95Ms: percentile(ms, 0.95),
    maxMs: percentile(ms, 1),
    bytes: samples.reduce((n, r) => n + r.bytes, 0),
  };
}
export async function runLoad({ orders, webOrigin, seconds = 30, mock = false }) {
  if (!Number.isInteger(seconds) || seconds < (mock ? 1 : 15) || seconds > 120) {
    throw new Error("Ventana admitida: 15–120 segundos.");
  }
  const port = loopbackOrigin(webOrigin);
  const profile = peakModel(orders);
  const agent = new http.Agent({ keepAlive: true, maxSockets: 4 });
  const active = new Set();
  const samples = [];
  try {
    const preflight = await getLocal(port, routes[0], agent);
    if (preflight.failure)
      throw new Error(
        `Preflight rechazado: ${preflight.failure} (HTTP ${preflight.status}). No se inició la ráfaga.`,
      );
    const directorySmoke = await getLocal(port, catalog, agent); // solo una consulta para respetar el límite por IP
    const planned = Math.ceil(seconds * profile.probeRps);
    const interval = 1000 / profile.probeRps;
    let skipped = 0;
    const start = performance.now();
    for (let i = 0; i < planned; i += 1) {
      const target = start + i * interval;
      const wait = target - performance.now();
      if (wait > 0) await sleep(wait);
      if (performance.now() > target + interval || active.size >= 4) {
        skipped += 1;
        continue;
      }
      const pending = getLocal(port, routes[i % routes.length], agent).then((sample) => {
        samples.push(sample);
        active.delete(pending);
      });
      active.add(pending);
    }
    await Promise.all(active);
    const merged = summarize(samples);
    const byRoute = Object.fromEntries(
      [...new Set(samples.map((s) => s.route))].map((route) => [
        route,
        summarize(samples.filter((s) => s.route === route)),
      ]),
    );
    const meetsGuard =
      merged.count > 0 &&
      merged.successful === merged.count &&
      skipped <= planned * 0.05 &&
      (merged.p95Ms ?? Infinity) <= 1200 &&
      !directorySmoke.failure;
    return {
      kind: mock ? "mock-del-instrumento (no DOMIGOO)" : "GET-anónimo-loopback",
      profile,
      measured: {
        windowSec: seconds,
        wallSec: round((performance.now() - start) / 1000),
        planned,
        skipped,
        ...merged,
        byRoute,
        directorySmoke: summarize([directorySmoke]),
      },
      acceptance: {
        passed: meetsGuard,
        p95MaxMs: 1200,
        skipMaxFraction: 0.05,
        requireAllLocalResponsesValid: true,
      },
      notMeasured: [
        "tráfico autenticado bajo carga",
        "GPS y PIN bajo carga",
        "autenticación concurrente",
        "usuarios físicos o internet",
        "24/7",
      ],
    };
  } finally {
    agent.destroy();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [orders = "30", seconds = "30", webOrigin = "http://127.0.0.1:18102", extra] =
    process.argv.slice(2);
  try {
    if (extra !== undefined)
      throw new Error(
        "Uso: node public-load.mjs [30|100|300] [ventana en segundos] [http://127.0.0.1:PUERTO]",
      );
    assertComposeLab(loopbackOrigin(webOrigin));
    const result = await runLoad({ orders: Number(orders), seconds: Number(seconds), webOrigin });
    console.log(JSON.stringify(result, null, 2));
    if (!result.acceptance.passed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
