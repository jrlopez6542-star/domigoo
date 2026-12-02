import { orderStatusLabel } from "./order-status";
import { formatBogotaDayMonthTime, TERMINAL_ORDER_STATUSES } from "./portal-helpers";

/**
 * ORDEN 057: lógica pura y controlador reutilizable para:
 * 1) Sondeo automático cada 15 s mientras haya pedidos no terminales y la pestaña esté visible,
 *    con pausa en segundo plano, refresco inmediato al volver, sin peticiones solapadas,
 *    espera creciente ante errores (30 s, 60 s, máx. 120 s) y limpieza al desmontar/cerrar sesión.
 * 2) Detección y anuncio único de cambios de estado entre refrescos (sin sonido).
 * 3) Formato de vencimiento del enlace de seguimiento en hora de Colombia y constantes de revocación.
 */

export const RESTAURANT_POLL_INTERVAL_MS = 15_000;
export const RESTAURANT_POLL_BACKOFF_MS = [30_000, 60_000, 120_000] as const;

export const RESTAURANT_POLL_ERROR_MESSAGE = "No pudimos actualizar. Reintentando…";
export const TRACKING_REVOKE_CONFIRM_MESSAGE = "El cliente dejará de ver el seguimiento.";
export const TRACKING_REVOKE_SUCCESS_MESSAGE = "Enlace revocado. Puedes generar uno nuevo.";

export type OrderStatusSnapshot = {
  id: string;
  referenceCode: string;
  status: string;
};

export type DetectedOrderStatusChange = {
  id: string;
  referenceCode: string;
  fromStatus: string;
  toStatus: string;
  announcement: string;
};

export function hasNonTerminalRestaurantOrder(orders: ReadonlyArray<{ status: string }>): boolean {
  return orders.some((order) => !TERMINAL_ORDER_STATUSES.has(order.status));
}

export function nextRestaurantPollingDelayMs(consecutiveErrors: number): number {
  if (consecutiveErrors <= 0) {
    return RESTAURANT_POLL_INTERVAL_MS;
  }
  const idx = Math.min(consecutiveErrors - 1, RESTAURANT_POLL_BACKOFF_MS.length - 1);
  return RESTAURANT_POLL_BACKOFF_MS[idx] ?? 120_000;
}

export function detectOrderStatusChanges(
  previousStatuses: ReadonlyMap<string, string>,
  nextOrders: ReadonlyArray<OrderStatusSnapshot>,
): DetectedOrderStatusChange[] {
  const changes: DetectedOrderStatusChange[] = [];
  for (const order of nextOrders) {
    const prev = previousStatuses.get(order.id);
    if (prev !== undefined && prev !== order.status) {
      changes.push({
        id: order.id,
        referenceCode: order.referenceCode,
        fromStatus: prev,
        toStatus: order.status,
        announcement: `Pedido ${order.referenceCode}: ahora ${orderStatusLabel(order.status)}`,
      });
    }
  }
  return changes;
}

export function buildOrderStatusMap(
  orders: ReadonlyArray<{ id: string; status: string }>,
): Map<string, string> {
  const map = new Map<string, string>();
  for (const order of orders) {
    map.set(order.id, order.status);
  }
  return map;
}

export function formatUpdatedAgoLabel(lastUpdatedAtMs: number | null, nowMs: number): string {
  if (lastUpdatedAtMs === null) {
    return "";
  }
  const seconds = Math.max(0, Math.floor((nowMs - lastUpdatedAtMs) / 1000));
  return `Actualizado hace ${String(seconds)}s`;
}

export type TrackingExpirationInfo = {
  expired: boolean;
  label: string;
};

export function formatTrackingExpiration(
  expiresAtIso: string | null | undefined,
  nowMs: number = Date.now(),
): TrackingExpirationInfo | null {
  if (typeof expiresAtIso !== "string" || expiresAtIso.trim().length === 0) {
    return null;
  }
  const parsed = new Date(expiresAtIso);
  if (Number.isNaN(parsed.getTime())) {
    return null;
  }
  if (parsed.getTime() <= nowMs) {
    return {
      expired: true,
      label: "Enlace vencido",
    };
  }
  const formatted = formatBogotaDayMonthTime(expiresAtIso);
  if (formatted === null) {
    return null;
  }
  return {
    expired: false,
    label: `Vence el ${formatted} (hora de Colombia)`,
  };
}

export type RestaurantOrderPollerOptions = {
  /** Ejecuta un refresco. Debe lanzar si falla la red o el servidor. */
  runRefresh: () => Promise<void>;
  /** Devuelve true solo si existe al menos un pedido no terminal y sesión activa. */
  shouldPoll: () => boolean;
  /** Devuelve true si la pestaña está visible (`document.visibilityState === "visible"`). */
  isVisible: () => boolean;
  /** Suscribe cambios de visibilidad y devuelve función de limpieza. */
  subscribeVisibility: (listener: () => void) => () => void;
  /** Notifica si el sondeo está en estado de error con reintento. */
  onErrorStateChange?: (hasError: boolean) => void;
};

export type RestaurantOrderPoller = {
  /** Recalcula el temporizador según `shouldPoll()` y `isVisible()`. */
  sync: () => void;
  /** Detiene temporizadores y desuscribe listeners (desmontaje o cierre de sesión). */
  stop: () => void;
  /** Dispara un ciclo inmediato si corresponde (no solapa si ya hay uno en curso). */
  triggerNow: () => Promise<void>;
  /** Expone contadores de estado para pruebas deterministas. */
  getState: () => {
    inFlight: boolean;
    consecutiveErrors: number;
    stopped: boolean;
    hasScheduledTimer: boolean;
  };
};

export function createRestaurantOrderPoller(
  options: RestaurantOrderPollerOptions,
): RestaurantOrderPoller {
  let stopped = false;
  let inFlight = false;
  let consecutiveErrors = 0;
  let timerId: ReturnType<typeof setTimeout> | null = null;

  function clearTimer() {
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
  }

  function scheduleNext() {
    clearTimer();
    if (stopped || inFlight || !options.shouldPoll() || !options.isVisible()) {
      return;
    }
    const delay = nextRestaurantPollingDelayMs(consecutiveErrors);
    timerId = setTimeout(() => {
      timerId = null;
      void executeCycle();
    }, delay);
  }

  async function executeCycle(): Promise<void> {
    if (stopped || inFlight || !options.shouldPoll() || !options.isVisible()) {
      return;
    }
    clearTimer();
    inFlight = true;
    try {
      await options.runRefresh();
      if (consecutiveErrors > 0) {
        consecutiveErrors = 0;
        options.onErrorStateChange?.(false);
      }
    } catch {
      consecutiveErrors += 1;
      options.onErrorStateChange?.(true);
    } finally {
      inFlight = false;
      scheduleNext();
    }
  }

  const handleVisibilityChange = () => {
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
  };

  const unsubscribeVisibility = options.subscribeVisibility(handleVisibilityChange);

  return {
    sync() {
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
    },
    async triggerNow() {
      await executeCycle();
    },
    stop() {
      if (stopped) {
        return;
      }
      stopped = true;
      clearTimer();
      unsubscribeVisibility();
    },
    getState() {
      return {
        inFlight,
        consecutiveErrors,
        stopped,
        hasScheduledTimer: timerId !== null,
      };
    },
  };
}
