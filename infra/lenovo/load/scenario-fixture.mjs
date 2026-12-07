// Disposable clone of an existing E2E test. Never call it in the working tree.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { peakModel } from "./public-load.mjs";

const focus = "ejecuta los 12 pasos del flujo completo";
const fixture = "/src/apps/api/test/flujo-completo.e2e-spec.ts";
const target = "/src/apps/api/test/lenovo-load.e2e-spec.ts";
const marker = "      // 10. Actualización del trayecto (at-dropoff)";
const guardPattern =
  /^postgresql:\/\/domigoo_test:lenovo-fixture-only@domigoo-load-[0-9a-f]{12}-db:5432\/domigoo_lenovo_load$/;

export function instrumentedSource(source, orders) {
  const model = peakModel(orders);
  if (source.split(marker).length !== 2 || source.split("await app.init();").length !== 2) {
    throw new Error("Cambió el fixture M40: revisa el ancla y el arranque antes de repetir.");
  }
  const volume = { 30: 8, 100: 16, 300: 32 }[orders];
  const gapMs = { 30: 450, 100: 300, 300: 210 }[orders];
  const authLoad =
    `
      // Lenovo: ráfaga acotada en la base PostGIS efímera, con actores exclusivamente sintéticos.
      // No amplificar artificialmente el GPS de un solo domiciliario: los pings ya se probaron arriba
      // y conservaron sus validaciones, ventana de coalescencia y controles de privacidad.
      const probes = ["tracking", "ofertas", "pedidos", "sesion"] as const;
      const samples = [];
      // Se crean como máximo 4 solicitudes en el mismo lote. Pausa entre lotes en lugar de
      // acumular ráfagas si el equipo no alcanza la velocidad objetivo.
      for (let offset = 0; offset < ${String(volume)}; offset += 4) {
        const group = await Promise.all(probes.map(async (probe) => {
          const started = performance.now();
          if (probe === "tracking") {
            const result = await request(server()).get(` +
    "`/v1/tracking/${trackingToken}`" +
    `).expect(200);
            expect(record(result.body)["status"]).toBe("PICKED_UP");
            expect(record(result.body)["courierLocation"]).toMatchObject({longitude: -73.914, latitude: 4.9662});
            expect(record(result.body)["customerPhone"]).toBeUndefined();
          } else if (probe === "ofertas") {
            const result = await request(server()).get("/v1/offers/available")
              .set("Authorization", ` +
    "`Bearer ${courier1.token}`" +
    `).expect(200);
            expect(Array.isArray(record(result.body)["offers"])).toBe(true);
          } else if (probe === "pedidos") {
            const result = await request(server()).get("/v1/orders/mine").set("Cookie", ownerCookie).expect(200);
            expect(record(result.body)["role"]).toBe("RESTAURANT");
            expect(JSON.stringify(record(result.body)["orders"])).toContain(orderId);
          } else {
            await request(server()).get("/v1/auth/me").set("Cookie", ownerCookie).expect(200);
          }
          return { probe, ms: performance.now() - started };
        }));
        samples.push(...group);
        if (offset + 4 < ${String(volume)}) await new Promise<void>((resolve) => setTimeout(resolve, ${String(gapMs)}));
      }
      const latency = samples.map(({ ms }) => ms).sort((a, b) => a - b);
      const p95 = latency[Math.ceil(latency.length * 0.95) - 1] ?? Infinity;
      console.info("[DOMIGOO_LENOVO_LOAD] " + JSON.stringify({
        profileOrdersDay: ${String(orders)}, executedReadProbes: samples.length, routes: probes,
        modeledAggregateRps: ${String(model.peakAllHttpHops)}, p95Ms: +p95.toFixed(2), lab: "fixture-postgis",
      }));
      expect(p95).toBeLessThanOrEqual(1500);

`;
  return source
    .replace("await app.init();", 'await app.listen(0, "127.0.0.1");')
    .replace(marker, authLoad + marker);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (
    process.env.DOMIGOO_LENOVO_LOAD_SCOPE !== "sandbox-docker-network" ||
    !guardPattern.test(process.env.DATABASE_URL ?? "")
  ) {
    console.error(
      "Suite rechazada: ejecución permitida solo en el contenedor y base efímera del arnés Lenovo.",
    );
    process.exitCode = 1;
  } else {
    try {
      const orders = Number(process.argv[2]);
      writeFileSync(target, instrumentedSource(readFileSync(fixture, "utf8"), orders), {
        flag: "wx",
      });
      const r = spawnSync(
        "pnpm",
        [
          "--filter",
          "@domigoo/api",
          "test",
          "--testPathPatterns=lenovo-load.e2e-spec",
          "--testNamePattern=" + focus,
        ],
        {
          cwd: "/src",
          timeout: 180000,
          stdio: "inherit",
        },
      );
      process.exitCode = r.status ?? 1;
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
