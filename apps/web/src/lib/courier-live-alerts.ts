/**
 * ORDEN 060: avisos en vivo para el portal web del domiciliario (sondeo de ofertas cada 10 s,
 * sonido Web Audio bajo gesto del usuario, vibración, repetición única a 60 s, título de pestaña,
 * cuenta regresiva por oferta, Screen Wake Lock y envío automático de ubicación cada 30 s).
 */

export const COURIER_OFFERS_POLL_INTERVAL_MS = 10_000;
export const COURIER_OFFERS_POLL_BACKOFF_MS = [20_000, 40_000, 60_000, 120_000] as const;
export const COURIER_OFFER_REPEAT_ALERT_MS = 60_000;
export const COURIER_LOCATION_SEND_INTERVAL_MS = 30_000;
export const COURIER_LOCATION_GEO_TIMEOUT_MS = 10_000;

export const COURIER_SOUND_PREF_STORAGE_KEY = "domigoo.courierSoundAlertsEnabled";
export const COURIER_VIBRATE_PATTERN = [200, 100, 200] as const;

export const COURIER_SOUND_ENABLE_BUTTON = "Activar avisos sonoros";
export const COURIER_SOUND_MUTE_BUTTON = "Silenciar avisos";
export const COURIER_SOUND_INACTIVE_NOTICE = "Activa los avisos para oír las ofertas nuevas";
export const COURIER_KEEP_SCREEN_OPEN_NOTICE = "Mantén esta pantalla abierta para recibir ofertas.";
export const COURIER_LOCATION_UNAVAILABLE_NOTICE =
  "Sin ubicación: no recibirás ofertas hasta recuperarla.";
export const COURIER_OFFERS_POLL_ERROR_MESSAGE = "No pudimos actualizar las ofertas. Reintentando…";

export type OfferCountdownInfo = {
  remainingMs: number;
  expired: boolean;
  label: string;
};

export function formatOfferCountdown(
  expiresAtIso: string | null | undefined,
  nowMs: number,
): OfferCountdownInfo {
  if (typeof expiresAtIso !== "string" || expiresAtIso.trim().length === 0) {
    return { remainingMs: 0, expired: false, label: "" };
  }
  const expiresMs = new Date(expiresAtIso).getTime();
  if (Number.isNaN(expiresMs)) {
    return { remainingMs: 0, expired: false, label: "" };
  }
  const remainingMs = Math.max(0, expiresMs - nowMs);
  if (remainingMs <= 0) {
    return { remainingMs: 0, expired: true, label: "Vence en 00:00" };
  }
  const totalSeconds = Math.ceil(remainingMs / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return {
    remainingMs,
    expired: false,
    label: `Vence en ${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`,
  };
}

export function isOfferExpired(expiresAtIso: string | null | undefined, nowMs: number): boolean {
  return formatOfferCountdown(expiresAtIso, nowMs).expired;
}

export function formatCourierTabTitle(pendingOfferCount: number, baseTitle: string): string {
  if (pendingOfferCount <= 0) {
    return baseTitle;
  }
  if (pendingOfferCount === 1) {
    return "(1) Nueva oferta · DOMIGOO";
  }
  return `(${String(pendingOfferCount)}) Nuevas ofertas · DOMIGOO`;
}

export function formatCourierLiveLocationStatus(
  lastSentAtMs: number | null,
  nowMs: number,
): string {
  if (lastSentAtMs === null) {
    return "Compartiendo ubicación en vivo…";
  }
  const seconds = Math.max(0, Math.floor((nowMs - lastSentAtMs) / 1000));
  return `Compartiendo ubicación en vivo · última hace ${String(seconds)}s`;
}

export function nextCourierOfferPollDelayMs(consecutiveErrors: number): number {
  if (consecutiveErrors <= 0) {
    return COURIER_OFFERS_POLL_INTERVAL_MS;
  }
  const idx = Math.min(consecutiveErrors - 1, COURIER_OFFERS_POLL_BACKOFF_MS.length - 1);
  return COURIER_OFFERS_POLL_BACKOFF_MS[idx] ?? 120_000;
}

export function readStoredSoundPreference(storage?: Pick<Storage, "getItem"> | null): boolean {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) {
    return false;
  }
  try {
    return target.getItem(COURIER_SOUND_PREF_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

export function writeStoredSoundPreference(
  enabled: boolean,
  storage?: Pick<Storage, "setItem"> | null,
): void {
  const target =
    storage !== undefined ? storage : typeof window !== "undefined" ? window.localStorage : null;
  if (!target) {
    return;
  }
  try {
    target.setItem(COURIER_SOUND_PREF_STORAGE_KEY, enabled ? "1" : "0");
  } catch {
    // Modo privado o almacenamiento no disponible
  }
}

export type MinimalOscillatorNode = {
  type?: string;
  frequency: { setValueAtTime: (value: number, startTime: number) => void };
  connect: (destination: unknown) => void;
  start: (when?: number) => void;
  stop: (when?: number) => void;
};

export type MinimalGainNode = {
  gain: {
    setValueAtTime: (value: number, startTime: number) => void;
    exponentialRampToValueAtTime?: (value: number, endTime: number) => void;
  };
  connect: (destination: unknown) => void;
};

export type MinimalAudioContext = {
  currentTime: number;
  state?: string;
  destination: unknown;
  resume?: () => Promise<void> | void;
  createOscillator: () => MinimalOscillatorNode;
  createGain: () => MinimalGainNode;
};

export type MinimalAudioContextConstructor = new () => MinimalAudioContext;

export type AudioTonePlayer = {
  play: () => boolean;
};

/**
 * Genera un tono corto de dos notas con Web Audio API (sin dependencias ni descargas externas).
 * Falla en silencio si el navegador no soporta Web Audio o bloquea la reproducción.
 */
export function createWebAudioTonePlayer(
  getAudioContextCtor?: () => MinimalAudioContextConstructor | null,
): AudioTonePlayer {
  let sharedCtx: MinimalAudioContext | null = null;

  function resolveCtor(): MinimalAudioContextConstructor | null {
    if (getAudioContextCtor) {
      return getAudioContextCtor();
    }
    if (typeof window === "undefined") {
      return null;
    }
    const win = window as unknown as {
      AudioContext?: MinimalAudioContextConstructor;
      webkitAudioContext?: MinimalAudioContextConstructor;
    };
    return win.AudioContext ?? win.webkitAudioContext ?? null;
  }

  function play(): boolean {
    try {
      if (!sharedCtx) {
        const Ctor = resolveCtor();
        if (!Ctor) {
          return false;
        }
        sharedCtx = new Ctor();
      }
      if (sharedCtx.state === "suspended" && typeof sharedCtx.resume === "function") {
        void Promise.resolve(sharedCtx.resume()).catch(() => undefined);
      }
      const now = sharedCtx.currentTime;
      const notes = [
        { freq: 880, start: now, duration: 0.12 },
        { freq: 1175, start: now + 0.14, duration: 0.16 },
      ];
      for (const note of notes) {
        const osc = sharedCtx.createOscillator();
        const gain = sharedCtx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(note.freq, note.start);
        gain.gain.setValueAtTime(0.18, note.start);
        if (typeof gain.gain.exponentialRampToValueAtTime === "function") {
          gain.gain.exponentialRampToValueAtTime(0.001, note.start + note.duration);
        }
        osc.connect(gain);
        gain.connect(sharedCtx.destination);
        osc.start(note.start);
        osc.stop(note.start + note.duration);
      }
      return true;
    } catch {
      return false;
    }
  }

  return { play };
}

export function triggerCourierVibration(
  vibrateFn?: ((pattern: number | number[]) => boolean) | null,
): boolean {
  const fn =
    vibrateFn !== undefined
      ? vibrateFn
      : typeof navigator !== "undefined" && typeof navigator.vibrate === "function"
        ? (pattern: number | number[]) => navigator.vibrate(pattern)
        : null;
  if (!fn) {
    return false;
  }
  try {
    return fn([...COURIER_VIBRATE_PATTERN]);
  } catch {
    return false;
  }
}

export type TimerApi = {
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout: (id: ReturnType<typeof setTimeout>) => void;
};

const defaultTimers: TimerApi = {
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => {
    globalThis.clearTimeout(id);
  },
};

export type CourierOfferPollerOptions = {
  runFetch: () => Promise<void>;
  shouldPoll: () => boolean;
  isVisible: () => boolean;
  subscribeVisibility: (listener: () => void) => () => void;
  onErrorStateChange?: (hasError: boolean) => void;
  timers?: TimerApi;
};

export type CourierOfferPoller = {
  sync: () => void;
  triggerNow: () => Promise<void>;
  stop: () => void;
  getState: () => {
    inFlight: boolean;
    consecutiveErrors: number;
    stopped: boolean;
    hasScheduledTimer: boolean;
  };
};

/**
 * Sondea `offers/available` cada 10 s mientras `shouldPoll()` (AVAILABLE + sesión) y `isVisible()`.
 * Sin peticiones solapadas, espera creciente ante error y limpieza de temporizadores.
 */
export function createCourierOfferPoller(options: CourierOfferPollerOptions): CourierOfferPoller {
  const timers = options.timers ?? defaultTimers;
  let stopped = false;
  let inFlight = false;
  let consecutiveErrors = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  const isStopped = () => stopped;

  function clearTimer() {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (isStopped() || inFlight || !options.shouldPoll() || !options.isVisible()) {
      return;
    }
    const delay = nextCourierOfferPollDelayMs(consecutiveErrors);
    timerId = timers.setTimeout(() => {
      timerId = null;
      void executeCycle();
    }, delay);
  }

  async function executeCycle(): Promise<void> {
    if (isStopped() || inFlight || !options.shouldPoll() || !options.isVisible()) {
      return;
    }
    clearTimer();
    inFlight = true;
    try {
      await options.runFetch();
      if (consecutiveErrors > 0) {
        consecutiveErrors = 0;
        options.onErrorStateChange?.(false);
      }
    } catch {
      consecutiveErrors += 1;
      options.onErrorStateChange?.(true);
    } finally {
      inFlight = false;
      if (!isStopped()) {
        scheduleNext();
      }
    }
  }

  const unsubscribeVisibility = options.subscribeVisibility(() => {
    if (stopped) {
      return;
    }
    if (!options.isVisible()) {
      clearTimer();
      return;
    }
    if (options.shouldPoll()) {
      void executeCycle();
    }
  });

  function sync() {
    if (stopped) {
      return;
    }
    if (!options.shouldPoll() || !options.isVisible()) {
      clearTimer();
      return;
    }
    if (!inFlight && timerId === null) {
      scheduleNext();
    }
  }

  async function triggerNow(): Promise<void> {
    await executeCycle();
  }

  function stop() {
    stopped = true;
    clearTimer();
    unsubscribeVisibility();
  }

  return {
    sync,
    triggerNow,
    stop,
    getState: () => ({
      inFlight,
      consecutiveErrors,
      stopped,
      hasScheduledTimer: timerId !== null,
    }),
  };
}

export type OfferAlertSnapshot = {
  offerId: string;
  expiresAt: string;
};

export type CourierOfferAlertManagerOptions = {
  isSoundEnabled: () => boolean;
  playSound: () => void;
  vibrate: () => void;
  getBaseTitle: () => string;
  setDocumentTitle: (title: string) => void;
  onNewOffers?: (newOfferIds: string[]) => void;
  now?: () => number;
  timers?: TimerApi;
};

export type CourierOfferAlertManager = {
  syncOffers: (offers: ReadonlyArray<OfferAlertSnapshot>) => string[];
  markOfferHandled: (offerId: string) => void;
  pruneExpired: () => void;
  reset: () => void;
  getPendingOfferIds: () => string[];
  getSeenOfferIds: () => string[];
};

/**
 * Recuerda los IDs de ofertas vistas, dispara sonido (solo si los avisos están activos) + vibración
 * una vez por ID nuevo, repite el sonido UNA sola vez a los 60 s si sigue sin respuesta y mantiene
 * sincronizado el título de la pestaña hasta que se atienda o venza.
 */
export function createCourierOfferAlertManager(
  options: CourierOfferAlertManagerOptions,
): CourierOfferAlertManager {
  const timers = options.timers ?? defaultTimers;
  const now = options.now ?? (() => Date.now());

  const seenIds = new Set<string>();
  const pendingExpires = new Map<string, string>();
  const repeatTimers = new Map<string, ReturnType<typeof setTimeout>>();
  const repeatedIds = new Set<string>();

  function cancelRepeatTimer(offerId: string) {
    const existing = repeatTimers.get(offerId);
    if (existing !== undefined) {
      timers.clearTimeout(existing);
      repeatTimers.delete(offerId);
    }
  }

  function updateTitle() {
    options.setDocumentTitle(formatCourierTabTitle(pendingExpires.size, options.getBaseTitle()));
  }

  function scheduleSingleRepeat(offerId: string) {
    if (repeatTimers.has(offerId) || repeatedIds.has(offerId)) {
      return;
    }
    const timer = timers.setTimeout(() => {
      repeatTimers.delete(offerId);
      const expiresAt = pendingExpires.get(offerId);
      if (expiresAt === undefined) {
        return;
      }
      if (isOfferExpired(expiresAt, now())) {
        pendingExpires.delete(offerId);
        updateTitle();
        return;
      }
      if (repeatedIds.has(offerId)) {
        return;
      }
      repeatedIds.add(offerId);
      if (options.isSoundEnabled()) {
        options.playSound();
      }
      options.vibrate();
    }, COURIER_OFFER_REPEAT_ALERT_MS);
    repeatTimers.set(offerId, timer);
  }

  function syncOffers(offers: ReadonlyArray<OfferAlertSnapshot>): string[] {
    const currentNow = now();
    const activeOffers = offers.filter((offer) => !isOfferExpired(offer.expiresAt, currentNow));
    const activeIds = new Set(activeOffers.map((offer) => offer.offerId));

    // Quitar ofertas que ya fueron atendidas, canceladas o vencidas
    for (const existingId of [...pendingExpires.keys()]) {
      if (!activeIds.has(existingId)) {
        cancelRepeatTimer(existingId);
        pendingExpires.delete(existingId);
      }
    }

    const newlyDetected: string[] = [];
    for (const offer of activeOffers) {
      pendingExpires.set(offer.offerId, offer.expiresAt);
      if (!seenIds.has(offer.offerId)) {
        seenIds.add(offer.offerId);
        newlyDetected.push(offer.offerId);
        scheduleSingleRepeat(offer.offerId);
      }
    }

    if (newlyDetected.length > 0) {
      if (options.isSoundEnabled()) {
        options.playSound();
      }
      options.vibrate();
      options.onNewOffers?.(newlyDetected);
    }

    updateTitle();
    return newlyDetected;
  }

  function markOfferHandled(offerId: string) {
    cancelRepeatTimer(offerId);
    pendingExpires.delete(offerId);
    seenIds.add(offerId);
    updateTitle();
  }

  function pruneExpired() {
    const currentNow = now();
    let changed = false;
    for (const [offerId, expiresAt] of [...pendingExpires.entries()]) {
      if (isOfferExpired(expiresAt, currentNow)) {
        cancelRepeatTimer(offerId);
        pendingExpires.delete(offerId);
        changed = true;
      }
    }
    if (changed) {
      updateTitle();
    }
  }

  function reset() {
    for (const timer of repeatTimers.values()) {
      timers.clearTimeout(timer);
    }
    repeatTimers.clear();
    pendingExpires.clear();
    repeatedIds.clear();
    seenIds.clear();
    updateTitle();
  }

  return {
    syncOffers,
    markOfferHandled,
    pruneExpired,
    reset,
    getPendingOfferIds: () => [...pendingExpires.keys()],
    getSeenOfferIds: () => [...seenIds],
  };
}

export type WakeLockSentinelLike = {
  released?: boolean;
  release: () => Promise<void> | void;
  addEventListener?: (type: string, listener: () => void) => void;
};

export type WakeLockApiLike = {
  request: (type: "screen") => Promise<WakeLockSentinelLike>;
};

export type CourierWakeLockControllerOptions = {
  isActive: () => boolean;
  isVisible: () => boolean;
  subscribeVisibility: (listener: () => void) => () => void;
  getWakeLockApi?: () => WakeLockApiLike | null;
};

export type CourierWakeLockController = {
  sync: () => Promise<void>;
  stop: () => Promise<void>;
  isHeld: () => boolean;
};

/**
 * Mantiene la pantalla encendida mediante Screen Wake Lock API mientras el domiciliario esté
 * AVAILABLE y la pestaña visible; falla en silencio si no existe y re-solicita al volver visible.
 */
export function createCourierWakeLockController(
  options: CourierWakeLockControllerOptions,
): CourierWakeLockController {
  let sentinel: WakeLockSentinelLike | null = null;
  let stopped = false;
  const isStopped = () => stopped;

  function resolveApi(): WakeLockApiLike | null {
    if (options.getWakeLockApi) {
      return options.getWakeLockApi();
    }
    if (typeof navigator === "undefined") {
      return null;
    }
    const nav = navigator as unknown as { wakeLock?: WakeLockApiLike };
    return nav.wakeLock && typeof nav.wakeLock.request === "function" ? nav.wakeLock : null;
  }

  async function releaseCurrent(): Promise<void> {
    const current = sentinel;
    sentinel = null;
    if (current) {
      try {
        await current.release();
      } catch {
        // Silencioso si el navegador ya lo liberó
      }
    }
  }

  async function acquireIfNeeded(): Promise<void> {
    if (isStopped() || !options.isActive() || !options.isVisible()) {
      await releaseCurrent();
      return;
    }
    if (sentinel && sentinel.released !== true) {
      return;
    }
    const api = resolveApi();
    if (!api) {
      return;
    }
    try {
      const acquired = await api.request("screen");
      if (isStopped() || !options.isActive() || !options.isVisible()) {
        try {
          await acquired.release();
        } catch {
          // Silencioso
        }
        return;
      }
      sentinel = acquired;
      acquired.addEventListener?.("release", () => {
        if (sentinel === acquired) {
          sentinel = null;
        }
      });
    } catch {
      // Falla en silencio cuando el navegador rechaza Wake Lock
      sentinel = null;
    }
  }

  const unsubscribeVisibility = options.subscribeVisibility(() => {
    if (stopped) {
      return;
    }
    void acquireIfNeeded();
  });

  async function stop(): Promise<void> {
    stopped = true;
    unsubscribeVisibility();
    await releaseCurrent();
  }

  return {
    sync: acquireIfNeeded,
    stop,
    isHeld: () => sentinel !== null && sentinel.released !== true,
  };
}

export type GeolocationPositionLike = {
  coords: {
    longitude: number;
    latitude: number;
    accuracy?: number | null;
  };
};

export type GeolocationErrorLike = {
  code?: number;
  PERMISSION_DENIED?: number;
  message?: string;
};

export type GeolocationApiLike = {
  getCurrentPosition: (
    success: (pos: GeolocationPositionLike) => void,
    error: (err: GeolocationErrorLike) => void,
    options?: { enableHighAccuracy?: boolean; timeout?: number; maximumAge?: number },
  ) => void;
};

export type CourierLiveLocationState = {
  active: boolean;
  sending: boolean;
  lastSentAtMs: number | null;
  unavailable: boolean;
};

export const GEOLOCATION_CONSENT_REQUIRED_CODE = "GEOLOCATION_CONSENT_REQUIRED";
export const AVAILABILITY_NOT_ACTIVE_CODE = "AVAILABILITY_NOT_ACTIVE";
export const COURIER_AVAILABILITY_SERVER_OFFLINE_NOTICE =
  "Tu disponibilidad pasó a Desconectado en el servidor. Conéctate de nuevo para recibir ofertas.";

export type CourierLiveLocationControllerOptions = {
  shouldSend: () => boolean;
  getGeolocationApi?: () => GeolocationApiLike | null;
  sendLocation: (coords: {
    longitude: number;
    latitude: number;
    accuracyM?: number;
  }) => Promise<void>;
  onConsentRevoked?: () => void;
  onAvailabilityInactive?: () => void;
  onStateChange?: (state: CourierLiveLocationState) => void;
  now?: () => number;
  timers?: TimerApi;
};

export type CourierLiveLocationController = {
  sync: () => void;
  triggerNow: () => Promise<void>;
  stop: () => void;
  getState: () => CourierLiveLocationState & { hasScheduledTimer: boolean };
};

function readLocationErrorCode(err: unknown): string | null {
  if (typeof err !== "object" || err === null) {
    return null;
  }
  const status = "status" in err ? (err as { status?: unknown }).status : undefined;
  const code = "code" in err ? (err as { code?: unknown }).code : undefined;
  if (status === 422 && typeof code === "string" && code.length > 0) {
    return code;
  }
  return null;
}

export function isGeolocationConsentRequiredError(err: unknown): boolean {
  return readLocationErrorCode(err) === GEOLOCATION_CONSENT_REQUIRED_CODE;
}

export function isAvailabilityNotActiveError(err: unknown): boolean {
  return readLocationErrorCode(err) === AVAILABILITY_NOT_ACTIVE_CODE;
}

/**
 * Envía `POST couriers/me/location` cada 30 s mientras `shouldSend()` (AVAILABLE + consentimiento
 * vigente). No solapa envíos, no persiste coordenadas en el navegador y no pasa a OFFLINE cuando
 * falla el GPS o se niega el permiso. Si la API responde 422 con `GEOLOCATION_CONSENT_REQUIRED` o
 * `AVAILABILITY_NOT_ACTIVE`, detiene los reintentos y sincroniza el estado en pantalla.
 */
export function createCourierLiveLocationController(
  options: CourierLiveLocationControllerOptions,
): CourierLiveLocationController {
  const timers = options.timers ?? defaultTimers;
  const now = options.now ?? (() => Date.now());

  let stopped = false;
  let inFlight = false;
  let generation = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let lastSentAtMs: number | null = null;
  let unavailable = false;
  const isStopped = () => stopped;
  const isStaleGeneration = (runGen: number) => generation !== runGen;

  function resolveGeoApi(): GeolocationApiLike | null {
    if (options.getGeolocationApi) {
      return options.getGeolocationApi();
    }
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      return null;
    }
    return navigator.geolocation;
  }

  function emitState() {
    options.onStateChange?.({
      active: !isStopped() && options.shouldSend(),
      sending: inFlight,
      lastSentAtMs,
      unavailable,
    });
  }

  function clearTimer() {
    if (timerId !== null) {
      timers.clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (isStopped() || inFlight || !options.shouldSend()) {
      return;
    }
    timerId = timers.setTimeout(() => {
      timerId = null;
      void executeSend();
    }, COURIER_LOCATION_SEND_INTERVAL_MS);
  }

  async function executeSend(): Promise<void> {
    if (isStopped() || inFlight || !options.shouldSend()) {
      emitState();
      return;
    }
    clearTimer();
    const runGeneration = generation;
    const geo = resolveGeoApi();
    if (!geo) {
      unavailable = true;
      emitState();
      scheduleNext();
      return;
    }

    inFlight = true;
    emitState();

    try {
      const pos = await new Promise<GeolocationPositionLike>((resolve, reject) => {
        geo.getCurrentPosition(
          (position) => {
            resolve(position);
          },
          (err) => {
            reject(new Error(err.message ?? "Geolocalización no disponible"));
          },
          {
            enableHighAccuracy: true,
            timeout: COURIER_LOCATION_GEO_TIMEOUT_MS,
            maximumAge: 0,
          },
        );
      });

      if (isStopped() || isStaleGeneration(runGeneration) || !options.shouldSend()) {
        return;
      }

      const rawAcc = pos.coords.accuracy;
      const accuracyM =
        typeof rawAcc === "number" && Number.isFinite(rawAcc) && rawAcc >= 0 && rawAcc <= 10000
          ? Math.round(rawAcc)
          : undefined;

      await options.sendLocation({
        longitude: pos.coords.longitude,
        latitude: pos.coords.latitude,
        ...(accuracyM !== undefined ? { accuracyM } : {}),
      });

      if (isStopped() || isStaleGeneration(runGeneration) || !options.shouldSend()) {
        return;
      }

      lastSentAtMs = now();
      unavailable = false;
    } catch (err) {
      if (isStopped() || isStaleGeneration(runGeneration)) {
        return;
      }
      if (isGeolocationConsentRequiredError(err)) {
        clearTimer();
        unavailable = false;
        options.onConsentRevoked?.();
        return;
      }
      if (isAvailabilityNotActiveError(err)) {
        clearTimer();
        unavailable = false;
        options.onAvailabilityInactive?.();
        return;
      }
      unavailable = true;
    } finally {
      inFlight = false;
      emitState();
      if (!isStopped() && options.shouldSend()) {
        scheduleNext();
      }
    }
  }

  function sync() {
    if (stopped) {
      return;
    }
    if (!options.shouldSend()) {
      generation += 1;
      clearTimer();
      inFlight = false;
      unavailable = false;
      emitState();
      return;
    }
    emitState();
    if (!inFlight && timerId === null) {
      void executeSend();
    }
  }

  async function triggerNow(): Promise<void> {
    await executeSend();
  }

  function stop() {
    stopped = true;
    generation += 1;
    clearTimer();
    inFlight = false;
    emitState();
  }

  return {
    sync,
    triggerNow,
    stop,
    getState: () => ({
      active: !stopped && options.shouldSend(),
      sending: inFlight,
      lastSentAtMs,
      unavailable,
      hasScheduledTimer: timerId !== null,
    }),
  };
}
