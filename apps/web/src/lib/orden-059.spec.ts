import fs from "node:fs";
import path from "node:path";
import {
  createRestaurantOrderPoller,
  detectOrderStatusChanges,
  hasNonTerminalRestaurantOrder,
} from "./restaurant-orders-polling.js";
import {
  buildOrderWaveMap,
  buildRepublishPrefill,
  buildWaveSearchDisplay,
  detectOrderWaveChanges,
  EXPIRED_ORDER_NOTICE,
  formatBogotaHourMinute,
  formatCountdownMmSs,
  formatSearchRadiusKm,
  hasActiveWaveCountdown,
  PUBLISH_OPEN_HELP_TEXT,
  readOrderSearchStatus,
  REPUBLISH_PREFILL_NOTICE,
  type OrderSearchStatus,
} from "./restaurant-wave-search.js";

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

type FakeClockController = {
  now: () => number;
  advanceByAsync: (ms: number) => Promise<void>;
  restore: () => void;
};

function installFakeClock(initialMs: number): FakeClockController {
  const originalSetTimeout = globalThis.setTimeout;
  const originalClearTimeout = globalThis.clearTimeout;
  let currentNow = initialMs;
  let nextId = 1;
  const timers = new Map<number, FakeTimerEntry>();

  globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number) => {
    const id = nextId;
    nextId += 1;
    const ms = typeof delay === "number" && Number.isFinite(delay) ? Math.max(0, delay) : 0;
    timers.set(id, {
      id,
      dueAt: currentNow + ms,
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
    now: () => currentNow,
    async advanceByAsync(ms: number): Promise<void> {
      const target = currentNow + ms;
      for (;;) {
        let nextTimer: FakeTimerEntry | null = null;
        for (const entry of timers.values()) {
          if (entry.dueAt <= target && (nextTimer === null || entry.dueAt < nextTimer.dueAt)) {
            nextTimer = entry;
          }
        }
        if (nextTimer === null) {
          currentNow = target;
          await flushMicrotasks();
          return;
        }
        timers.delete(nextTimer.id);
        currentNow = nextTimer.dueAt;
        nextTimer.callback();
        await flushMicrotasks();
      }
    },
    restore() {
      timers.clear();
      globalThis.setTimeout = originalSetTimeout;
      globalThis.clearTimeout = originalClearTimeout;
    },
  };
}

describe("ORDEN 059 — pantalla buscando domiciliario por oleadas y republicación de vencidos", () => {
  it("1) formatea radio X,X km, hora Colombia hh:mm y cuenta regresiva mm:ss con temporizadores falsos", async () => {
    const startMs = new Date("2026-12-02T20:00:00.000Z").getTime(); // 15:00 hora Colombia
    const clock = installFakeClock(startMs);
    try {
      expect(formatSearchRadiusKm(5000)).toBe("5,0 km");
      expect(formatSearchRadiusKm(6500)).toBe("6,5 km");
      expect(formatSearchRadiusKm(8000)).toBe("8,0 km");
      expect(formatBogotaHourMinute("2026-12-02T20:15:00.000Z")).toBe("15:15");
      expect(formatBogotaHourMinute("2026-12-03T05:00:00.000Z")).toBe("00:00");
      expect(formatBogotaHourMinute("invalida")).toBeNull();

      const targetIso = "2026-12-02T20:03:00.000Z";
      expect(formatCountdownMmSs(targetIso, clock.now())).toBe("03:00");
      await clock.advanceByAsync(1000);
      expect(formatCountdownMmSs(targetIso, clock.now())).toBe("02:59");
      await clock.advanceByAsync(178_000);
      expect(formatCountdownMmSs(targetIso, clock.now())).toBe("00:01");
      await clock.advanceByAsync(5000);
      expect(formatCountdownMmSs(targetIso, clock.now())).toBe("00:00");
    } finally {
      clock.restore();
    }
  });

  it("2) render lógico por estado: con ofertas, sin ofertas y última oleada (sin identidades)", () => {
    const nowMs = new Date("2026-12-02T20:00:30.000Z").getTime();

    // Con ofertas pendientes (oleada 1 de 5)
    const withOffers: OrderSearchStatus = {
      wave: 1,
      maxWaves: 5,
      currentRadiusMeters: 5000,
      nextWaveAt: "2026-12-02T20:03:00.000Z",
      expiresAt: "2026-12-02T20:15:00.000Z",
      offersPending: 3,
    };
    const dispOffers = buildWaveSearchDisplay(withOffers, nowMs);
    expect(dispOffers.headline).toBe(
      "Buscando domiciliario… búsqueda 1 de 5 · radio 5,0 km · próxima búsqueda en 02:30 · vence a las 15:15 (hora de Colombia)",
    );
    expect(dispOffers.offersLine).toBe("Hay 3 ofertas pendientes de respuesta");
    expect(dispOffers.isLastWave).toBe(false);

    // Con 1 oferta pendiente (singular natural en español)
    expect(buildWaveSearchDisplay({ ...withOffers, offersPending: 1 }, nowMs).offersLine).toBe(
      "Hay 1 oferta pendiente de respuesta",
    );

    // Sin ofertas pendientes (0)
    const withoutOffers: OrderSearchStatus = {
      wave: 2,
      maxWaves: 5,
      currentRadiusMeters: 6500,
      nextWaveAt: "2026-12-02T20:06:00.000Z",
      expiresAt: "2026-12-02T20:15:00.000Z",
      offersPending: 0,
    };
    const dispZero = buildWaveSearchDisplay(withoutOffers, nowMs);
    expect(dispZero.headline).toBe(
      "Buscando domiciliario… búsqueda 2 de 5 · radio 6,5 km · próxima búsqueda en 05:30 · vence a las 15:15 (hora de Colombia)",
    );
    expect(dispZero.offersLine).toBe(
      "Todavía no hay domiciliarios disponibles cerca; seguiremos buscando hasta las 15:15.",
    );

    // Última oleada (nextWaveAt === null)
    const lastWave: OrderSearchStatus = {
      wave: 5,
      maxWaves: 5,
      currentRadiusMeters: 8000,
      nextWaveAt: null,
      expiresAt: "2026-12-02T20:15:00.000Z",
      offersPending: 0,
    };
    const dispLast = buildWaveSearchDisplay(lastWave, nowMs);
    expect(dispLast.headline).toBe(
      "Buscando domiciliario… búsqueda 5 de 5 (última búsqueda) · radio 8,0 km · vence a las 15:15 (hora de Colombia)",
    );
    expect(dispLast.nextWaveCountdown).toBeNull();
    expect(dispLast.isLastWave).toBe(true);
  });

  it("3) solo anuncia cambios de oleada en aria-live cuando cambia wave (no en cada segundo)", () => {
    const wave1 = {
      id: "ord-1",
      referenceCode: "059A",
      status: "SEEKING_COURIER",
      search: {
        wave: 1,
        maxWaves: 5,
        currentRadiusMeters: 5000,
        nextWaveAt: "2026-12-02T20:03:00.000Z",
        expiresAt: "2026-12-02T20:15:00.000Z",
        offersPending: 0,
      },
    };
    const prevWaves = buildOrderWaveMap([wave1]);

    // Misma oleada -> cero anuncios
    expect(detectOrderWaveChanges(prevWaves, [wave1])).toEqual([]);

    // Cambia a oleada 2 -> exactamente un anuncio claro
    const wave2 = {
      ...wave1,
      search: {
        ...wave1.search,
        wave: 2,
        currentRadiusMeters: 6500,
        nextWaveAt: "2026-12-02T20:06:00.000Z",
      },
    };
    expect(detectOrderWaveChanges(prevWaves, [wave2])).toEqual([
      {
        id: "ord-1",
        referenceCode: "059A",
        fromWave: 1,
        toWave: 2,
        announcement: "Pedido 059A: búsqueda 2 de 5, radio 6,5 km",
      },
    ]);
  });

  it("4) republicación precarga datos del pedido vencido, deja vacíos los faltantes y NUNCA marca declaraciones", () => {
    const full = buildRepublishPrefill({
      foodAmountCop: 34000,
      deliveryFeeCop: 7000,
      paymentMethod: "TRANSFER",
      customerName: "  Camila Prueba  ",
      customerPhone: " +573001112233 ",
      dropoffAddress: " Calle 12 # 4-50, Tocancipá ",
    });
    expect(full).toEqual({
      foodAmountCop: "34000",
      deliveryFeeCop: "7000",
      paymentMethod: "TRANSFER",
      customerName: "Camila Prueba",
      customerPhone: "+573001112233",
      dropoffAddress: "Calle 12 # 4-50, Tocancipá",
      publishMode: "OPEN",
      customerDataDeclared: false,
      geoConsentChecked: false,
    });

    // Faltan campos (null/undefined) -> vacíos sin error, medio por defecto CASH, declaraciones false
    const partial = buildRepublishPrefill(
      {
        foodAmountCop: null,
        deliveryFeeCop: undefined,
        paymentMethod: null,
        customerName: null,
        customerPhone: null,
        dropoffAddress: null,
      },
      null,
    );
    expect(partial).toEqual({
      foodAmountCop: "",
      deliveryFeeCop: "",
      paymentMethod: "CASH",
      customerName: "",
      customerPhone: "",
      dropoffAddress: "",
      publishMode: "OPEN",
      customerDataDeclared: false,
      geoConsentChecked: false,
    });
  });

  it("5) sondeo ORDEN 057 detecta transición de SEEKING_COURIER a ACCEPTED con temporizadores falsos", async () => {
    const clock = installFakeClock(new Date("2026-12-02T20:00:00.000Z").getTime());
    let currentOrders: Array<{
      id: string;
      referenceCode: string;
      status: string;
      search?: OrderSearchStatus;
    }> = [
      {
        id: "ord-59",
        referenceCode: "059B",
        status: "SEEKING_COURIER",
        search: {
          wave: 1,
          maxWaves: 5,
          currentRadiusMeters: 5000,
          nextWaveAt: "2026-12-02T20:03:00.000Z",
          expiresAt: "2026-12-02T20:15:00.000Z",
          offersPending: 1,
        },
      },
    ];
    let prevStatuses = new Map([["ord-59", "SEEKING_COURIER"]]);
    const announcements: string[] = [];

    expect(hasActiveWaveCountdown(currentOrders, null)).toBe(true);
    expect(hasNonTerminalRestaurantOrder(currentOrders)).toBe(true);

    const poller = createRestaurantOrderPoller({
      runRefresh: async () => {
        const changes = detectOrderStatusChanges(prevStatuses, currentOrders);
        announcements.push(...changes.map((c) => c.announcement));
        prevStatuses = new Map(currentOrders.map((o) => [o.id, o.status]));
        await Promise.resolve();
      },
      shouldPoll: () => hasNonTerminalRestaurantOrder(currentOrders),
      isVisible: () => true,
      subscribeVisibility: () => () => {},
    });

    try {
      poller.sync();
      // Al cabo de 15s cambia a ACCEPTED
      currentOrders = [
        {
          id: "ord-59",
          referenceCode: "059B",
          status: "ACCEPTED",
        },
      ];
      await clock.advanceByAsync(15_000);

      expect(announcements).toEqual(["Pedido 059B: ahora Domiciliario asignado"]);
      expect(hasActiveWaveCountdown(currentOrders, null)).toBe(false);
    } finally {
      poller.stop();
      clock.restore();
    }
  });

  it("6) textos exactos y cableado en restaurant-portal.tsx sin cifras inventadas ni aria-live en la cuenta regresiva", () => {
    expect(PUBLISH_OPEN_HELP_TEXT).toBe(
      "Si no hay domiciliarios cerca en este momento, seguiremos buscando por unos minutos.",
    );
    expect(PUBLISH_OPEN_HELP_TEXT).not.toMatch(/\d/);
    expect(EXPIRED_ORDER_NOTICE).toBe("Nadie aceptó este pedido.");
    expect(REPUBLISH_PREFILL_NOTICE.length).toBeGreaterThan(20);
    expect(readOrderSearchStatus(null)).toBeNull();
    expect(readOrderSearchStatus({ wave: "1" })).toBeNull();

    const portalPath = path.resolve(process.cwd(), "src/components/restaurant-portal.tsx");
    const src = fs.readFileSync(portalPath, "utf8");
    expect(src).toContain("PUBLISH_OPEN_HELP_TEXT");
    expect(src).toContain("EXPIRED_ORDER_NOTICE");
    expect(src).toContain('router.push("/restaurante/pedidos")');
    expect(src).toContain("handleRepublishOrder");
    expect(src).toContain("setCustomerDataDeclared(prefill.customerDataDeclared)");
    expect(src).toContain("detectOrderWaveChanges");
    expect(src).not.toContain("no está disponible en el radio");
    // El contenedor de búsqueda no debe tener aria-live (solo la región de anuncios de estado/oleada).
    const searchPanelStart = src.indexOf("order-search-panel-");
    const searchPanelChunk = src.slice(searchPanelStart, searchPanelStart + 800);
    expect(searchPanelChunk).not.toContain("aria-live");
  });
});
