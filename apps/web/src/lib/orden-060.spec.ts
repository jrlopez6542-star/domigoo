import { readFileSync } from "node:fs";
import path from "node:path";
import { ProxyError } from "./api-client";
import {
  AVAILABILITY_NOT_ACTIVE_CODE,
  COURIER_KEEP_SCREEN_OPEN_NOTICE,
  COURIER_LOCATION_SEND_INTERVAL_MS,
  COURIER_LOCATION_UNAVAILABLE_NOTICE,
  COURIER_OFFER_REPEAT_ALERT_MS,
  COURIER_OFFERS_POLL_INTERVAL_MS,
  COURIER_SOUND_ENABLE_BUTTON,
  COURIER_SOUND_INACTIVE_NOTICE,
  COURIER_SOUND_PREF_STORAGE_KEY,
  COURIER_VIBRATE_PATTERN,
  createCourierLiveLocationController,
  createCourierOfferAlertManager,
  createCourierOfferPoller,
  createCourierWakeLockController,
  createWebAudioTonePlayer,
  formatCourierLiveLocationStatus,
  formatCourierTabTitle,
  formatOfferCountdown,
  GEOLOCATION_CONSENT_REQUIRED_CODE,
  isAvailabilityNotActiveError,
  isGeolocationConsentRequiredError,
  nextCourierOfferPollDelayMs,
  readStoredSoundPreference,
  triggerCourierVibration,
  writeStoredSoundPreference,
  type GeolocationApiLike,
  type GeolocationErrorLike,
  type GeolocationPositionLike,
  type MinimalAudioContext,
  type TimerApi,
  type WakeLockApiLike,
  type WakeLockSentinelLike,
} from "./courier-live-alerts";

/** Cola de temporizadores falsos determinista (compatible con Jest ESM). */
function createFakeClock(initialMs = 1_764_700_000_000) {
  let nowMs = initialMs;
  let nextId = 1;
  const tasks = new Map<number, { runAt: number; fn: () => void }>();

  const timers: TimerApi = {
    setTimeout: (fn, ms) => {
      const id = nextId;
      nextId += 1;
      tasks.set(id, { runAt: nowMs + Math.max(0, ms), fn });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout: (id) => {
      tasks.delete(id as unknown as number);
    },
  };

  async function flushMicrotasks(rounds = 8): Promise<void> {
    for (let i = 0; i < rounds; i += 1) {
      await Promise.resolve();
    }
  }

  async function advanceBy(ms: number): Promise<void> {
    const target = nowMs + ms;
    for (let guard = 0; guard < 10_000; guard += 1) {
      let earliestId: number | null = null;
      let earliestAt = Infinity;
      for (const [id, task] of tasks.entries()) {
        if (task.runAt <= target && task.runAt < earliestAt) {
          earliestAt = task.runAt;
          earliestId = id;
        }
      }
      if (earliestId === null) {
        break;
      }
      const next = tasks.get(earliestId);
      tasks.delete(earliestId);
      nowMs = earliestAt;
      next?.fn();
      await flushMicrotasks();
    }
    nowMs = target;
    await flushMicrotasks();
  }

  return {
    timers,
    now: () => nowMs,
    advanceBy,
    flushMicrotasks,
    pendingCount: () => tasks.size,
  };
}

describe("ORDEN 060 — Domiciliario web: avisos de oferta nueva y ubicación en vivo", () => {
  it("usa los textos exactos, prefijo domigoo. en localStorage y patrón de vibración [200,100,200]", () => {
    expect(COURIER_SOUND_PREF_STORAGE_KEY.startsWith("domigoo.")).toBe(true);
    expect([...COURIER_VIBRATE_PATTERN]).toEqual([200, 100, 200]);
    expect(COURIER_SOUND_ENABLE_BUTTON).toBe("Activar avisos sonoros");
    expect(COURIER_SOUND_INACTIVE_NOTICE).toBe("Activa los avisos para oír las ofertas nuevas");
    expect(COURIER_KEEP_SCREEN_OPEN_NOTICE).toBe(
      "Mantén esta pantalla abierta para recibir ofertas.",
    );
    expect(COURIER_LOCATION_UNAVAILABLE_NOTICE).toBe(
      "Sin ubicación: no recibirás ofertas hasta recuperarla.",
    );
    expect(formatCourierTabTitle(1, "DOMIGOO")).toBe("(1) Nueva oferta · DOMIGOO");
    expect(formatCourierTabTitle(0, "DOMIGOO")).toBe("DOMIGOO");
    expect(formatCourierLiveLocationStatus(10_000, 17_400)).toBe(
      "Compartiendo ubicación en vivo · última hace 7s",
    );

    const store = new Map<string, string>();
    const mockStorage = {
      getItem: (k: string) => store.get(k) ?? null,
      setItem: (k: string, v: string) => {
        store.set(k, v);
      },
    };
    expect(readStoredSoundPreference(mockStorage)).toBe(false);
    writeStoredSoundPreference(true, mockStorage);
    expect(readStoredSoundPreference(mockStorage)).toBe(true);
    writeStoredSoundPreference(false, mockStorage);
    expect(readStoredSoundPreference(mockStorage)).toBe(false);
  });

  it("reproduce tono corto con Web Audio (mock de AudioContext) y vibra con [200,100,200]", () => {
    let resumeCalls = 0;
    let oscCreated = 0;
    let oscStarted = 0;
    let oscStopped = 0;

    class MockAudioContext implements MinimalAudioContext {
      currentTime = 1.0;
      state = "suspended";
      destination = {};
      resume() {
        resumeCalls += 1;
        this.state = "running";
      }
      createOscillator() {
        oscCreated += 1;
        return {
          type: "sine",
          frequency: { setValueAtTime: () => undefined },
          connect: () => undefined,
          start: () => {
            oscStarted += 1;
          },
          stop: () => {
            oscStopped += 1;
          },
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => undefined,
            exponentialRampToValueAtTime: () => undefined,
          },
          connect: () => undefined,
        };
      }
    }

    const player = createWebAudioTonePlayer(() => MockAudioContext);
    expect(player.play()).toBe(true);
    expect(resumeCalls).toBe(1);
    expect(oscCreated).toBe(2);
    expect(oscStarted).toBe(2);
    expect(oscStopped).toBe(2);

    const missingPlayer = createWebAudioTonePlayer(() => null);
    expect(missingPlayer.play()).toBe(false);

    const vibratePatterns: Array<number | number[]> = [];
    expect(
      triggerCourierVibration((pattern) => {
        vibratePatterns.push(pattern);
        return true;
      }),
    ).toBe(true);
    expect(vibratePatterns).toEqual([[200, 100, 200]]);
    expect(triggerCourierVibration(null)).toBe(false);
  });

  it("detecta una sola oferta nueva sin repetir por el mismo ID, suena solo con avisos activos, repite UNA vez a 60 s y actualiza título", async () => {
    const clock = createFakeClock(1_764_700_000_000);
    let soundEnabled = false;
    let soundCalls = 0;
    let vibrateCalls = 0;
    let docTitle = "DOMIGOO";

    const manager = createCourierOfferAlertManager({
      isSoundEnabled: () => soundEnabled,
      playSound: () => {
        soundCalls += 1;
      },
      vibrate: () => {
        vibrateCalls += 1;
      },
      getBaseTitle: () => "DOMIGOO",
      setDocumentTitle: (next) => {
        docTitle = next;
      },
      now: clock.now,
      timers: clock.timers,
    });

    const exp1 = new Date(clock.now() + 180_000).toISOString();

    // 1. Con avisos sonoros apagados: detecta la oferta nueva, vibra y cambia título, pero NO suena.
    expect(manager.syncOffers([{ offerId: "off-1", expiresAt: exp1 }])).toEqual(["off-1"]);
    expect(soundCalls).toBe(0);
    expect(vibrateCalls).toBe(1);
    expect(docTitle).toBe("(1) Nueva oferta · DOMIGOO");

    // 2. Siguiente sondeo con el MISMO id: NO vuelve a disparar sonido ni vibración.
    expect(manager.syncOffers([{ offerId: "off-1", expiresAt: exp1 }])).toEqual([]);
    expect(soundCalls).toBe(0);
    expect(vibrateCalls).toBe(1);

    // 3. Activar avisos sonoros y avanzar a los 60 s -> repite UNA sola vez (no en bucle).
    soundEnabled = true;
    await clock.advanceBy(COURIER_OFFER_REPEAT_ALERT_MS - 1);
    expect(soundCalls).toBe(0);
    await clock.advanceBy(1);
    expect(soundCalls).toBe(1);
    expect(vibrateCalls).toBe(2);

    // Avanzar otros 60 s (total 120 s): NO debe repetir en bucle.
    await clock.advanceBy(COURIER_OFFER_REPEAT_ALERT_MS);
    expect(soundCalls).toBe(1);
    expect(vibrateCalls).toBe(2);

    // 4. Al atender la oferta se restaura el título de la pestaña.
    manager.markOfferHandled("off-1");
    expect(docTitle).toBe("DOMIGOO");

    // 5. Nueva oferta off-2 con avisos activos -> suena de inmediato; si vence antes de 60 s NO repite y restaura título.
    const exp2 = new Date(clock.now() + 30_000).toISOString();
    expect(manager.syncOffers([{ offerId: "off-2", expiresAt: exp2 }])).toEqual(["off-2"]);
    expect(soundCalls).toBe(2);
    expect(docTitle).toBe("(1) Nueva oferta · DOMIGOO");

    await clock.advanceBy(30_000);
    manager.pruneExpired();
    expect(docTitle).toBe("DOMIGOO");

    await clock.advanceBy(COURIER_OFFER_REPEAT_ALERT_MS);
    expect(soundCalls).toBe(2);
    expect(clock.pendingCount()).toBe(0);
  });

  it("formatea cuenta regresiva «Vence en mm:ss» y marca vencida al llegar a 0", () => {
    const base = 1_764_700_000_000;
    const expiresAt = new Date(base + 180_000).toISOString();

    expect(formatOfferCountdown(expiresAt, base)).toEqual({
      remainingMs: 180_000,
      expired: false,
      label: "Vence en 03:00",
    });
    expect(formatOfferCountdown(expiresAt, base + 175_000)).toEqual({
      remainingMs: 5_000,
      expired: false,
      label: "Vence en 00:05",
    });
    expect(formatOfferCountdown(expiresAt, base + 180_000)).toEqual({
      remainingMs: 0,
      expired: true,
      label: "Vence en 00:00",
    });
  });

  it("sondea cada 10 s solo mientras AVAILABLE y visible, sin solapamiento y con espera creciente ante error", async () => {
    const clock = createFakeClock();
    let available = true;
    let visible = true;
    let visibilityListener: (() => void) | null = null;
    let fetchCalls = 0;
    let failNext = false;
    let releaseSlowFetch: (() => void) | null = null;
    const errorStates: boolean[] = [];

    const poller = createCourierOfferPoller({
      runFetch: async () => {
        fetchCalls += 1;
        if (releaseSlowFetch !== null) {
          await new Promise<void>((resolve) => {
            releaseSlowFetch = resolve;
          });
        }
        if (failNext) {
          throw new Error("fallo de red");
        }
      },
      shouldPoll: () => available,
      isVisible: () => visible,
      subscribeVisibility: (fn) => {
        visibilityListener = fn;
        return () => {
          visibilityListener = null;
        };
      },
      onErrorStateChange: (hasErr) => {
        errorStates.push(hasErr);
      },
      timers: clock.timers,
    });

    // Programar ciclo normal de 10 s
    poller.sync();
    expect(poller.getState().hasScheduledTimer).toBe(true);
    await clock.advanceBy(COURIER_OFFERS_POLL_INTERVAL_MS);
    expect(fetchCalls).toBe(1);

    // No solapar peticiones mientras una sigue en vuelo
    releaseSlowFetch = () => undefined;
    await clock.advanceBy(COURIER_OFFERS_POLL_INTERVAL_MS);
    expect(fetchCalls).toBe(2);
    expect(poller.getState().inFlight).toBe(true);
    void poller.triggerNow();
    await clock.advanceBy(30_000);
    expect(fetchCalls).toBe(2); // Sin solapamiento
    const done = releaseSlowFetch;
    releaseSlowFetch = null;
    done();
    await clock.flushMicrotasks();
    expect(poller.getState().inFlight).toBe(false);

    // Espera creciente ante error: 20 s -> 40 s -> 60 s -> 120 s
    expect(nextCourierOfferPollDelayMs(1)).toBe(20_000);
    expect(nextCourierOfferPollDelayMs(2)).toBe(40_000);
    expect(nextCourierOfferPollDelayMs(3)).toBe(60_000);
    expect(nextCourierOfferPollDelayMs(4)).toBe(120_000);

    failNext = true;
    await clock.advanceBy(COURIER_OFFERS_POLL_INTERVAL_MS);
    expect(fetchCalls).toBe(3);
    expect(errorStates[errorStates.length - 1]).toBe(true);

    // A los 10 s todavía no reintenta (backoff = 20 s)
    await clock.advanceBy(10_000);
    expect(fetchCalls).toBe(3);
    failNext = false;
    await clock.advanceBy(10_000);
    expect(fetchCalls).toBe(4);
    expect(errorStates[errorStates.length - 1]).toBe(false);

    // Ocultar pestaña pausa temporizador; volver visible consulta de inmediato
    visible = false;
    (visibilityListener as (() => void) | null)?.();
    expect(poller.getState().hasScheduledTimer).toBe(false);
    await clock.advanceBy(30_000);
    expect(fetchCalls).toBe(4);

    visible = true;
    (visibilityListener as (() => void) | null)?.();
    await clock.flushMicrotasks();
    expect(fetchCalls).toBe(5);

    // Pasar a OFFLINE detiene el sondeo y limpia temporizadores
    available = false;
    poller.sync();
    expect(poller.getState().hasScheduledTimer).toBe(false);
    await clock.advanceBy(30_000);
    expect(fetchCalls).toBe(5);

    poller.stop();
    expect(clock.pendingCount()).toBe(0);
  });

  it("adquiere Screen Wake Lock al estar AVAILABLE, vuelve a pedirlo al regresar la visibilidad y falla en silencio si no existe", async () => {
    let active = true;
    let visible = true;
    let visibilityListener: (() => void) | null = null;
    let requestCalls = 0;
    let releaseCalls = 0;
    const sentinels: WakeLockSentinelLike[] = [];

    const wakeLockApi: WakeLockApiLike = {
      request: () => {
        requestCalls += 1;
        const sentinel: WakeLockSentinelLike = {
          released: false,
          release: () => {
            releaseCalls += 1;
            sentinel.released = true;
          },
        };
        sentinels.push(sentinel);
        return Promise.resolve(sentinel);
      },
    };

    const controller = createCourierWakeLockController({
      isActive: () => active,
      isVisible: () => visible,
      subscribeVisibility: (fn) => {
        visibilityListener = fn;
        return () => {
          visibilityListener = null;
        };
      },
      getWakeLockApi: () => wakeLockApi,
    });

    await controller.sync();
    expect(requestCalls).toBe(1);
    expect(controller.isHeld()).toBe(true);

    // Al perder visibilidad se libera; al volver visible se vuelve a solicitar
    visible = false;
    (visibilityListener as (() => void) | null)?.();
    await Promise.resolve();
    expect(releaseCalls).toBe(1);
    expect(controller.isHeld()).toBe(false);

    visible = true;
    (visibilityListener as (() => void) | null)?.();
    await Promise.resolve();
    expect(requestCalls).toBe(2);
    expect(controller.isHeld()).toBe(true);

    // Al pasar a OFFLINE libera el Wake Lock
    active = false;
    await controller.sync();
    expect(releaseCalls).toBe(2);
    expect(sentinels[sentinels.length - 1]?.released).toBe(true);
    await controller.stop();

    // Falla en silencio si el navegador no soporta wakeLock o rechaza
    const unsupported = createCourierWakeLockController({
      isActive: () => true,
      isVisible: () => true,
      subscribeVisibility: () => () => undefined,
      getWakeLockApi: () => null,
    });
    await expect(unsupported.sync()).resolves.toBeUndefined();
    expect(unsupported.isHeld()).toBe(false);
    await unsupported.stop();
  });

  it("envía ubicación cada 30 s mientras AVAILABLE + consentimiento, se detiene al pasar a OFFLINE o revocar, y maneja permiso denegado sin solapamiento", async () => {
    const clock = createFakeClock(1_764_700_000_000);
    let available = true;
    let consentActive = true;
    let geoMode: "ok" | "denied" | "slow" = "ok";
    let slowResolve: ((pos: GeolocationPositionLike) => void) | null = null;
    const sentPoints: Array<{ longitude: number; latitude: number; accuracyM?: number }> = [];
    const geoOptionsSeen: Array<{ enableHighAccuracy?: boolean; timeout?: number }> = [];
    let consentRevokedCallbacks = 0;

    const mockGeo: GeolocationApiLike = {
      getCurrentPosition: (onSuccess, onError, opts) => {
        geoOptionsSeen.push({
          ...(opts?.enableHighAccuracy !== undefined
            ? { enableHighAccuracy: opts.enableHighAccuracy }
            : {}),
          ...(opts?.timeout !== undefined ? { timeout: opts.timeout } : {}),
        });
        if (geoMode === "denied") {
          const err: GeolocationErrorLike = { code: 1, PERMISSION_DENIED: 1 };
          onError(err);
          return;
        }
        if (geoMode === "slow") {
          slowResolve = onSuccess;
          return;
        }
        onSuccess({
          coords: { longitude: -73.9134, latitude: 4.9659, accuracy: 14.6 },
        });
      },
    };

    let failSendWithNeedsConsent = false;
    const controller = createCourierLiveLocationController({
      shouldSend: () => available && consentActive,
      getGeolocationApi: () => mockGeo,
      sendLocation: (coords) => {
        if (failSendWithNeedsConsent) {
          return Promise.reject(
            new ProxyError(
              "Hace falta el consentimiento de geolocalización",
              422,
              GEOLOCATION_CONSENT_REQUIRED_CODE,
            ),
          );
        }
        sentPoints.push(coords);
        return Promise.resolve();
      },
      onConsentRevoked: () => {
        consentRevokedCallbacks += 1;
        consentActive = false;
      },
      now: clock.now,
      timers: clock.timers,
    });

    // 1. Envío inicial inmediato + opción enableHighAccuracy y timeout razonable
    controller.sync();
    await clock.flushMicrotasks();
    expect(sentPoints).toEqual([{ longitude: -73.9134, latitude: 4.9659, accuracyM: 15 }]);
    expect(geoOptionsSeen[0]).toEqual({ enableHighAccuracy: true, timeout: 10_000 });
    expect(controller.getState().unavailable).toBe(false);
    expect(controller.getState().lastSentAtMs).toBe(clock.now());

    // 2. A los 30 s envía de nuevo
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS);
    expect(sentPoints).toHaveLength(2);

    // 3. No solapamiento mientras getCurrentPosition está en curso
    geoMode = "slow";
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS);
    expect(controller.getState().sending).toBe(true);
    void controller.triggerNow();
    expect(geoOptionsSeen).toHaveLength(3);
    const resolveSlow = slowResolve as ((pos: GeolocationPositionLike) => void) | null;
    resolveSlow?.({
      coords: { longitude: -73.914, latitude: 4.966, accuracy: 10 },
    });
    await clock.flushMicrotasks();
    expect(sentPoints).toHaveLength(3);

    // 4. Permiso denegado: marca unavailable sin pasar available a false
    geoMode = "denied";
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS);
    expect(controller.getState().unavailable).toBe(true);
    expect(available).toBe(true);
    expect(sentPoints).toHaveLength(3);

    // 5. Recuperación de señal limpia el estado unavailable
    geoMode = "ok";
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS);
    expect(controller.getState().unavailable).toBe(false);
    expect(sentPoints).toHaveLength(4);

    // 6. Pasar a OFFLINE detiene envíos y limpia temporizadores
    available = false;
    controller.sync();
    expect(controller.getState().hasScheduledTimer).toBe(false);
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS * 2);
    expect(sentPoints).toHaveLength(4);

    // 7. Volver AVAILABLE y que la API rechace por consentimiento revocado (código estable 422) detiene el envío
    available = true;
    failSendWithNeedsConsent = true;
    controller.sync();
    await clock.flushMicrotasks();
    expect(consentRevokedCallbacks).toBe(1);
    expect(consentActive).toBe(false);
    expect(controller.getState().unavailable).toBe(false);
    expect(controller.getState().hasScheduledTimer).toBe(false);
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS * 2);
    expect(sentPoints).toHaveLength(4);

    controller.stop();
    expect(clock.pendingCount()).toBe(0);
  });

  it("ORDEN 062c: detecta consentimiento faltante y disponibilidad inactiva por código estable 422 (no por texto) y detiene envíos", async () => {
    expect(
      isGeolocationConsentRequiredError(
        new ProxyError("Texto distinto", 422, GEOLOCATION_CONSENT_REQUIRED_CODE),
      ),
    ).toBe(true);
    expect(
      isGeolocationConsentRequiredError(
        new Error("Hace falta el consentimiento de geolocalización"),
      ),
    ).toBe(false);
    expect(
      isAvailabilityNotActiveError(
        new ProxyError("Otro mensaje", 422, AVAILABILITY_NOT_ACTIVE_CODE),
      ),
    ).toBe(true);
    expect(
      isAvailabilityNotActiveError(new ProxyError("La disponibilidad no está activa", 422)),
    ).toBe(false);

    const clock = createFakeClock(2_000_000);
    let available = true;
    let inactiveCallbacks = 0;
    let sendAttempts = 0;

    const mockGeo: GeolocationApiLike = {
      getCurrentPosition: (success) => {
        success({ coords: { longitude: -73.9134, latitude: 4.9659, accuracy: 10 } });
      },
    };

    const controller = createCourierLiveLocationController({
      shouldSend: () => available,
      getGeolocationApi: () => mockGeo,
      sendLocation: () => {
        sendAttempts += 1;
        return Promise.reject(
          new ProxyError("La disponibilidad no está activa", 422, AVAILABILITY_NOT_ACTIVE_CODE),
        );
      },
      onAvailabilityInactive: () => {
        inactiveCallbacks += 1;
        available = false;
      },
      now: clock.now,
      timers: clock.timers,
    });

    controller.sync();
    await clock.flushMicrotasks();

    expect(sendAttempts).toBe(1);
    expect(inactiveCallbacks).toBe(1);
    expect(available).toBe(false);
    expect(controller.getState().unavailable).toBe(false);
    expect(controller.getState().hasScheduledTimer).toBe(false);

    // No reintenta cada 30 s tras pasar a OFFLINE
    await clock.advanceBy(COURIER_LOCATION_SEND_INTERVAL_MS * 3);
    expect(sendAttempts).toBe(1);

    controller.stop();
  });

  it("no guarda coordenadas en localStorage, usa turquesa de marca #79D5D0 y respeta prefers-reduced-motion en CSS", () => {
    const portalSource = readFileSync(
      path.join(process.cwd(), "src/components/courier-portal.tsx"),
      "utf8",
    );
    const liveModuleSource = readFileSync(
      path.join(process.cwd(), "src/lib/courier-live-alerts.ts"),
      "utf8",
    );
    const cssSource = readFileSync(path.join(process.cwd(), "src/styles/domigoo.css"), "utf8");

    expect(portalSource).toContain("createCourierOfferPoller");
    expect(portalSource).toContain("createCourierOfferAlertManager");
    expect(portalSource).toContain("createCourierWakeLockController");
    expect(portalSource).toContain("createCourierLiveLocationController");
    expect(portalSource).toContain("consents/current?purpose=GEOLOCATION");
    expect(liveModuleSource).not.toContain('setItem("longitude');
    expect(liveModuleSource).not.toContain('setItem("latitude');
    expect(cssSource).toContain(".dg-offer-card--new");
    expect(cssSource.toLowerCase()).toContain("#79d5d0");
    expect(cssSource.toLowerCase()).not.toContain("#0f766e");
    expect(cssSource).toContain("@media (prefers-reduced-motion: reduce)");
  });
});
