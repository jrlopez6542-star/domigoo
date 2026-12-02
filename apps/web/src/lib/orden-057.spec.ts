import fs from "node:fs";
import path from "node:path";
import {
  buildOrderStatusMap,
  createRestaurantOrderPoller,
  detectOrderStatusChanges,
  formatTrackingExpiration,
  formatUpdatedAgoLabel,
  hasNonTerminalRestaurantOrder,
  nextRestaurantPollingDelayMs,
  RESTAURANT_POLL_ERROR_MESSAGE,
  RESTAURANT_POLL_INTERVAL_MS,
  TRACKING_REVOKE_CONFIRM_MESSAGE,
  TRACKING_REVOKE_SUCCESS_MESSAGE,
} from "./restaurant-orders-polling.js";

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

type FakeTimerEntry = {
  id: number;
  dueAt: number;
  callback: () => void;
};

type FakeTimersController = {
  advanceByAsync: (ms: number) => Promise<void>;
  restore: () => void;
};

function installFakeTimers(): FakeTimersController {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let now = 0;
  let nextId = 1;
  const timers = new Map<number, FakeTimerEntry>();

  globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number) => {
    const id = nextId;
    nextId += 1;
    const ms = typeof delay === "number" && Number.isFinite(delay) ? Math.max(0, delay) : 0;
    timers.set(id, {
      id,
      dueAt: now + ms,
      callback: () => {
        callback();
      },
    });
    return id as unknown as ReturnType<typeof setTimeout>;
  }) as unknown as typeof setTimeout;

  globalThis.clearTimeout = ((handle?: ReturnType<typeof setTimeout>) => {
    if (typeof handle === "number") {
      timers.delete(handle);
    }
  }) as unknown as typeof clearTimeout;

  return {
    async advanceByAsync(ms: number): Promise<void> {
      const target = now + ms;
      for (;;) {
        let nextTimer: FakeTimerEntry | null = null;
        for (const entry of timers.values()) {
          if (entry.dueAt <= target && (nextTimer === null || entry.dueAt < nextTimer.dueAt)) {
            nextTimer = entry;
          }
        }
        if (nextTimer === null) {
          break;
        }
        timers.delete(nextTimer.id);
        now = nextTimer.dueAt;
        nextTimer.callback();
        await flushMicrotasks();
      }
      now = target;
      await flushMicrotasks();
    },
    restore(): void {
      timers.clear();
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

describe("ORDEN 057 — Sondeo automático de pedidos, revocar enlace y vencimiento visible", () => {
  let fakeTimers: FakeTimersController | null = null;

  afterEach(() => {
    fakeTimers?.restore();
    fakeTimers = null;
  });

  it("1) temporizadores falsos: refresca cada 15 s mientras hay pedidos no terminales y se detiene cuando todos son terminales", async () => {
    fakeTimers = installFakeTimers();
    let activeOrders = [{ status: "SEEKING_COURIER" }];
    let refreshCount = 0;

    const poller = createRestaurantOrderPoller({
      runRefresh: () => {
        refreshCount += 1;
        return Promise.resolve();
      },
      shouldPoll: () => hasNonTerminalRestaurantOrder(activeOrders),
      isVisible: () => true,
      subscribeVisibility: () => () => {},
    });

    poller.sync();
    expect(refreshCount).toBe(0);

    await fakeTimers.advanceByAsync(RESTAURANT_POLL_INTERVAL_MS - 1);
    expect(refreshCount).toBe(0);

    await fakeTimers.advanceByAsync(1);
    expect(refreshCount).toBe(1);

    await fakeTimers.advanceByAsync(RESTAURANT_POLL_INTERVAL_MS);
    expect(refreshCount).toBe(2);

    // Todos los pedidos pasan a terminales -> deja de programar ciclos
    activeOrders = [{ status: "DELIVERED" }, { status: "CANCELLED_RESTAURANT" }];
    poller.sync();
    await fakeTimers.advanceByAsync(60_000);
    expect(refreshCount).toBe(2);
    expect(poller.getState().hasScheduledTimer).toBe(false);

    poller.stop();
  });

  it("2) pausa cuando la pestaña queda oculta y refresca inmediatamente al volver a ser visible", async () => {
    fakeTimers = installFakeTimers();
    let visible = true;
    const visibility = { listener: null as (() => void) | null };
    let refreshCount = 0;

    const poller = createRestaurantOrderPoller({
      runRefresh: () => {
        refreshCount += 1;
        return Promise.resolve();
      },
      shouldPoll: () => true,
      isVisible: () => visible,
      subscribeVisibility: (listener) => {
        visibility.listener = listener;
        return () => {
          visibility.listener = null;
        };
      },
    });

    poller.sync();
    // Pasa a segundo plano -> pausa
    visible = false;
    visibility.listener?.();
    expect(poller.getState().hasScheduledTimer).toBe(false);

    await fakeTimers.advanceByAsync(120_000);
    expect(refreshCount).toBe(0);

    // Vuelve a ser visible -> refresca de inmediato sin esperar 15 s
    visible = true;
    visibility.listener?.();
    await flushMicrotasks();
    expect(refreshCount).toBe(1);

    // Luego continúa cada 15 s
    await fakeTimers.advanceByAsync(RESTAURANT_POLL_INTERVAL_MS);
    expect(refreshCount).toBe(2);

    poller.stop();
  });

  it("3) no solapa peticiones cuando una consulta sigue en vuelo", async () => {
    fakeTimers = installFakeTimers();
    let refreshCount = 0;
    const pending = { resolve: null as (() => void) | null };
    const visibility = { listener: null as (() => void) | null };

    const poller = createRestaurantOrderPoller({
      runRefresh: () => {
        refreshCount += 1;
        return new Promise<void>((resolve) => {
          pending.resolve = resolve;
        });
      },
      shouldPoll: () => true,
      isVisible: () => true,
      subscribeVisibility: (listener) => {
        visibility.listener = listener;
        return () => {
          visibility.listener = null;
        };
      },
    });

    poller.sync();
    await fakeTimers.advanceByAsync(RESTAURANT_POLL_INTERVAL_MS);
    expect(refreshCount).toBe(1);
    expect(poller.getState().inFlight).toBe(true);

    // Aunque vuelva visibilidad o pasen otros 30 s o se invoque triggerNow, no se lanza una segunda petición
    visibility.listener?.();
    await poller.triggerNow();
    await fakeTimers.advanceByAsync(30_000);
    expect(refreshCount).toBe(1);

    // Al resolver la primera, vuelve a programar el ciclo normal de 15 s
    pending.resolve?.();
    await flushMicrotasks();
    expect(poller.getState().inFlight).toBe(false);

    await fakeTimers.advanceByAsync(RESTAURANT_POLL_INTERVAL_MS);
    expect(refreshCount).toBe(2);

    pending.resolve?.();
    await flushMicrotasks();
    poller.stop();
  });

  it("4) espera creciente ante errores (30 s, 60 s, máx. 120 s), avisa error y limpia al recuperarse y al desmontar", async () => {
    fakeTimers = installFakeTimers();
    expect(nextRestaurantPollingDelayMs(0)).toBe(15_000);
    expect(nextRestaurantPollingDelayMs(1)).toBe(30_000);
    expect(nextRestaurantPollingDelayMs(2)).toBe(60_000);
    expect(nextRestaurantPollingDelayMs(3)).toBe(120_000);
    expect(nextRestaurantPollingDelayMs(8)).toBe(120_000);

    let failMode = true;
    let refreshCount = 0;
    const errorEvents: boolean[] = [];
    let unsubscribed = false;
    const visibility = { listener: null as (() => void) | null };

    const poller = createRestaurantOrderPoller({
      runRefresh: () => {
        refreshCount += 1;
        if (failMode) {
          return Promise.reject(new Error("Network error"));
        }
        return Promise.resolve();
      },
      shouldPoll: () => true,
      isVisible: () => true,
      subscribeVisibility: (listener) => {
        visibility.listener = listener;
        return () => {
          unsubscribed = true;
          visibility.listener = null;
        };
      },
      onErrorStateChange: (hasError) => {
        errorEvents.push(hasError);
      },
    });

    poller.sync();

    // Primer fallo a los 15 s -> próximo reintento en 30 s
    await fakeTimers.advanceByAsync(15_000);
    expect(refreshCount).toBe(1);
    expect(errorEvents).toEqual([true]);

    await fakeTimers.advanceByAsync(29_999);
    expect(refreshCount).toBe(1);
    await fakeTimers.advanceByAsync(1);
    expect(refreshCount).toBe(2);

    // Segundo fallo -> próximo reintento en 60 s
    await fakeTimers.advanceByAsync(59_999);
    expect(refreshCount).toBe(2);
    await fakeTimers.advanceByAsync(1);
    expect(refreshCount).toBe(3);

    // Tercer fallo -> próximo reintento en 120 s (máximo)
    await fakeTimers.advanceByAsync(119_999);
    expect(refreshCount).toBe(3);
    await fakeTimers.advanceByAsync(1);
    expect(refreshCount).toBe(4);

    // Cuarto fallo -> sigue tope de 120 s; ahora se recupera en el siguiente intento
    failMode = false;
    await fakeTimers.advanceByAsync(120_000);
    expect(refreshCount).toBe(5);
    expect(errorEvents[errorEvents.length - 1]).toBe(false);
    expect(poller.getState().consecutiveErrors).toBe(0);

    // Tras recuperarse vuelve a 15 s
    await fakeTimers.advanceByAsync(15_000);
    expect(refreshCount).toBe(6);

    // stop() limpia temporizadores y listener
    poller.stop();
    expect(unsubscribed).toBe(true);
    expect(poller.getState().stopped).toBe(true);
    expect(poller.getState().hasScheduledTimer).toBe(false);

    visibility.listener?.();
    await fakeTimers.advanceByAsync(120_000);
    expect(refreshCount).toBe(6);
  });

  it("5) detecta cambio de estado entre dos refrescos y lo anuncia una sola vez", () => {
    const initial = [
      { id: "o-1", referenceCode: "057A", status: "SEEKING_COURIER" },
      { id: "o-2", referenceCode: "057B", status: "ACCEPTED" },
    ];
    let prevMap = buildOrderStatusMap(initial);

    // Primer refresco: o-1 cambia a ACCEPTED
    const next1 = [
      { id: "o-1", referenceCode: "057A", status: "ACCEPTED" },
      { id: "o-2", referenceCode: "057B", status: "ACCEPTED" },
    ];
    const changes1 = detectOrderStatusChanges(prevMap, next1);
    expect(changes1).toEqual([
      {
        id: "o-1",
        referenceCode: "057A",
        fromStatus: "SEEKING_COURIER",
        toStatus: "ACCEPTED",
        announcement: "Pedido 057A: ahora Domiciliario asignado",
      },
    ]);
    prevMap = buildOrderStatusMap(next1);

    // Segundo refresco idéntico: NO se repite el anuncio
    const changes2 = detectOrderStatusChanges(prevMap, next1);
    expect(changes2).toEqual([]);
  });

  it("6) formatea «Actualizado hace Xs» y vencimiento del enlace en hora de Colombia (y estado vencido)", () => {
    expect(formatUpdatedAgoLabel(null, 10_000)).toBe("");
    expect(formatUpdatedAgoLabel(10_000, 10_000)).toBe("Actualizado hace 0s");
    expect(formatUpdatedAgoLabel(10_000, 25_400)).toBe("Actualizado hace 15s");

    // 2026-12-03T03:30:00Z = 02/12 22:30 en America/Bogota (UTC-5)
    const nowBefore = new Date("2026-12-02T20:00:00.000Z").getTime();
    expect(formatTrackingExpiration("2026-12-03T03:30:00.000Z", nowBefore)).toEqual({
      expired: false,
      label: "Vence el 02/12 a las 22:30 (hora de Colombia)",
    });

    // Medianoche en Bogotá: 2026-12-03T05:05:00Z = 03/12 00:05
    expect(formatTrackingExpiration("2026-12-03T05:05:00.000Z", nowBefore)).toEqual({
      expired: false,
      label: "Vence el 03/12 a las 00:05 (hora de Colombia)",
    });

    // Ya vencido
    const nowAfter = new Date("2026-12-03T04:00:00.000Z").getTime();
    expect(formatTrackingExpiration("2026-12-03T03:30:00.000Z", nowAfter)).toEqual({
      expired: true,
      label: "Enlace vencido",
    });

    expect(formatTrackingExpiration(null, nowBefore)).toBeNull();
    expect(formatTrackingExpiration("fecha-invalida", nowBefore)).toBeNull();
  });

  it("7) el proxy ya permite orders/:id/tracking-link/revoke y restaurant-portal.tsx conserva los textos y accesibilidad exigidos", () => {
    const proxySource = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/api/proxy/[...path]/route.ts"),
      "utf8",
    );
    const portalSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/restaurant-portal.tsx"),
      "utf8",
    );

    expect(proxySource).toContain('"orders"');
    expect(portalSource).toContain("createRestaurantOrderPoller");
    expect(portalSource).toContain('document.addEventListener("visibilitychange"');
    expect(portalSource).toContain("tracking-link/revoke");
    expect(portalSource).toContain('aria-live="polite"');
    expect(RESTAURANT_POLL_ERROR_MESSAGE).toBe("No pudimos actualizar. Reintentando…");
    expect(TRACKING_REVOKE_CONFIRM_MESSAGE).toContain("El cliente dejará de ver el seguimiento");
    expect(TRACKING_REVOKE_SUCCESS_MESSAGE).toBe("Enlace revocado. Puedes generar uno nuevo.");
  });
});
