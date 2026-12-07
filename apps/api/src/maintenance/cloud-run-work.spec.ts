import { runCloudTick } from "./cloud-run-work.js";
import { useInProcessClock } from "./external-clock.js";

describe("relojes de DOMIGOO para Cloud Run", () => {
  it("mantiene los relojes de Vercel y solo los desactiva al habilitar su reemplazo", () => {
    expect(useInProcessClock({ NODE_ENV: "production", VERCEL_ENV: "production" })).toBe(true);
    expect(useInProcessClock({ NODE_ENV: "production", DOMIGOO_EXTERNAL_CLOCKS: "1" })).toBe(false);
    expect(useInProcessClock({ NODE_ENV: "test" })).toBe(false);
  });

  it("preserva el orden de expiración/asignación antes de las notificaciones", async () => {
    const steps: string[] = [];
    const at = new Date("2026-01-01T00:00:00Z");
    const stepsFor = (key: string) => (now: Date) => {
      expect(now).toBe(at);
      steps.push(key);
      return Promise.resolve();
    };
    await runCloudTick(
      {
        runTick: stepsFor("pedidos"),
        advanceSubscriptions: stepsFor("suscripciones"),
        drainNotifications: stepsFor("notificaciones"),
      },
      at,
    );
    expect(steps[0]).toBe("pedidos");
    expect(steps).toHaveLength(3);
  });

  it("reporta un fallo sin impedir la notificación independiente", async () => {
    let drained = false;
    await expect(
      runCloudTick({
        runTick: () => Promise.resolve(),
        advanceSubscriptions: () => Promise.reject(new Error("falló")),
        drainNotifications: () => {
          drained = true;
          return Promise.resolve();
        },
      }),
    ).rejects.toThrow("no terminaron");
    expect(drained).toBe(true);
  });
});
