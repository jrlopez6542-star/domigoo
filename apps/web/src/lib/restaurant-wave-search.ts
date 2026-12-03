/**
 * ORDEN 059: utilidades puras para la pantalla de «buscando domiciliario» por oleadas
 * y la republicación con precarga de un pedido vencido (`EXPIRED`) en el portal del restaurante.
 */

export const PUBLISH_OPEN_HELP_TEXT =
  "Si no hay domiciliarios cerca en este momento, seguiremos buscando por unos minutos.";

export const EXPIRED_ORDER_NOTICE = "Nadie aceptó este pedido.";

export const COURIER_UNAVAILABLE_REASON_CODE = "COURIER_UNAVAILABLE" as const;

export const COURIER_UNAVAILABLE_CANCEL_NOTICE =
  "El domiciliario asignado ya no está disponible y cancelamos este pedido antes de la recogida. Puedes publicarlo de nuevo.";

export const PUBLIC_TRACKING_COURIER_UNAVAILABLE_NOTICE =
  "Pedido cancelado. El restaurante te contactará.";

export const REPUBLISH_PREFILL_NOTICE =
  "Precargamos los datos del pedido anterior. Revisa los campos, crea el borrador y vuelve a confirmar la declaración antes de publicar.";

export function isCourierUnavailableCancellation(
  order: { status: string; cancelReasonCode?: string | null | undefined } | null | undefined,
): boolean {
  return (
    order !== null &&
    order !== undefined &&
    order.status === "CANCELLED_ADMIN" &&
    order.cancelReasonCode === COURIER_UNAVAILABLE_REASON_CODE
  );
}

export type OrderSearchStatus = {
  wave: number;
  maxWaves: number;
  currentRadiusMeters: number;
  nextWaveAt: string | null;
  expiresAt: string | null;
  offersPending: number;
};

export function readOrderSearchStatus(raw: unknown): OrderSearchStatus | null {
  if (typeof raw !== "object" || raw === null) {
    return null;
  }
  const r = raw as Record<string, unknown>;
  const wave = r["wave"];
  const maxWaves = r["maxWaves"];
  const currentRadiusMeters = r["currentRadiusMeters"];
  const offersPending = r["offersPending"];
  const nextWaveAt = r["nextWaveAt"];
  const expiresAt = r["expiresAt"];
  if (
    typeof wave !== "number" ||
    !Number.isFinite(wave) ||
    typeof maxWaves !== "number" ||
    !Number.isFinite(maxWaves) ||
    typeof currentRadiusMeters !== "number" ||
    !Number.isFinite(currentRadiusMeters) ||
    typeof offersPending !== "number" ||
    !Number.isFinite(offersPending)
  ) {
    return null;
  }
  return {
    wave: Math.max(1, Math.trunc(wave)),
    maxWaves: Math.max(1, Math.trunc(maxWaves)),
    currentRadiusMeters: Math.max(0, currentRadiusMeters),
    nextWaveAt: typeof nextWaveAt === "string" && nextWaveAt.trim().length > 0 ? nextWaveAt : null,
    expiresAt: typeof expiresAt === "string" && expiresAt.trim().length > 0 ? expiresAt : null,
    offersPending: Math.max(0, Math.trunc(offersPending)),
  };
}

/**
 * Formatea un instante ISO como `hh:mm` (24 horas) en zona horaria de Colombia (`America/Bogota`).
 */
export function formatBogotaHourMinute(iso: string | null | undefined): string | null {
  if (typeof iso !== "string" || iso.trim().length === 0) {
    return null;
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return null;
  }
  const parts = new Intl.DateTimeFormat("es-CO", {
    timeZone: "America/Bogota",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);
  const byType = new Map(parts.map((part) => [part.type, part.value]));
  const rawHour = byType.get("hour");
  const minute = byType.get("minute");
  if (!rawHour || !minute) {
    return null;
  }
  const hour = rawHour === "24" ? "00" : rawHour.padStart(2, "0");
  return `${hour}:${minute.padStart(2, "0")}`;
}

/**
 * Formatea metros como `X,X km` con coma decimal (español de Colombia).
 */
export function formatSearchRadiusKm(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) {
    return "0,0 km";
  }
  return `${(meters / 1000).toFixed(1).replace(".", ",")} km`;
}

/**
 * Cuenta regresiva local `mm:ss` hasta `targetIso`. Devuelve `null` si `targetIso` es nulo/inválido.
 */
export function formatCountdownMmSs(
  targetIso: string | null | undefined,
  nowMs: number,
): string | null {
  if (typeof targetIso !== "string" || targetIso.trim().length === 0) {
    return null;
  }
  const targetMs = new Date(targetIso).getTime();
  if (Number.isNaN(targetMs)) {
    return null;
  }
  const remainingSeconds = Math.max(0, Math.floor((targetMs - nowMs) / 1000));
  const minutes = Math.floor(remainingSeconds / 60);
  const seconds = remainingSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

export type WaveSearchDisplay = {
  headline: string;
  offersLine: string;
  radiusLabel: string;
  nextWaveCountdown: string | null;
  expiresAtTime: string | null;
  isLastWave: boolean;
};

/**
 * Construye los textos visibles de la tarjeta de búsqueda en `SEEKING_COURIER`.
 * No incluye identidades de domiciliarios (solo el contador `offersPending`).
 */
export function buildWaveSearchDisplay(
  search: OrderSearchStatus,
  nowMs: number,
): WaveSearchDisplay {
  const radiusLabel = formatSearchRadiusKm(search.currentRadiusMeters);
  const nextWaveCountdown = formatCountdownMmSs(search.nextWaveAt, nowMs);
  const expiresAtTime = formatBogotaHourMinute(search.expiresAt);
  const isLastWave = search.nextWaveAt === null || search.wave >= search.maxWaves;

  const segments: string[] = [
    nextWaveCountdown === null
      ? `Buscando domiciliario… búsqueda ${String(search.wave)} de ${String(search.maxWaves)} (última búsqueda)`
      : `Buscando domiciliario… búsqueda ${String(search.wave)} de ${String(search.maxWaves)}`,
    `radio ${radiusLabel}`,
  ];
  if (nextWaveCountdown !== null) {
    segments.push(`próxima búsqueda en ${nextWaveCountdown}`);
  }
  if (expiresAtTime !== null) {
    segments.push(`vence a las ${expiresAtTime} (hora de Colombia)`);
  }

  let offersLine: string;
  if (search.offersPending > 0) {
    offersLine =
      search.offersPending === 1
        ? "Hay 1 oferta pendiente de respuesta"
        : `Hay ${String(search.offersPending)} ofertas pendientes de respuesta`;
  } else if (expiresAtTime !== null) {
    offersLine = `Todavía no hay domiciliarios disponibles cerca; seguiremos buscando hasta las ${expiresAtTime}.`;
  } else {
    offersLine = "Todavía no hay domiciliarios disponibles cerca; seguiremos buscando.";
  }

  return {
    headline: segments.join(" · "),
    offersLine,
    radiusLabel,
    nextWaveCountdown,
    expiresAtTime,
    isLastWave,
  };
}

export type OrderWaveSnapshot = {
  id: string;
  referenceCode: string;
  status: string;
  search?: OrderSearchStatus | undefined;
};

export type DetectedOrderWaveChange = {
  id: string;
  referenceCode: string;
  fromWave: number;
  toWave: number;
  announcement: string;
};

export function buildOrderWaveMap(orders: ReadonlyArray<OrderWaveSnapshot>): Map<string, number> {
  const map = new Map<string, number>();
  for (const order of orders) {
    if (order.status === "SEEKING_COURIER" && order.search) {
      map.set(order.id, order.search.wave);
    }
  }
  return map;
}

/**
 * Detecta cambios de oleada entre sondeos para anunciarlos en `aria-live` sin anunciar cada segundo.
 */
export function detectOrderWaveChanges(
  previousWaves: ReadonlyMap<string, number>,
  nextOrders: ReadonlyArray<OrderWaveSnapshot>,
): DetectedOrderWaveChange[] {
  const changes: DetectedOrderWaveChange[] = [];
  for (const order of nextOrders) {
    if (order.status !== "SEEKING_COURIER" || !order.search) {
      continue;
    }
    const prevWave = previousWaves.get(order.id);
    if (prevWave !== undefined && prevWave !== order.search.wave) {
      const radiusLabel = formatSearchRadiusKm(order.search.currentRadiusMeters);
      changes.push({
        id: order.id,
        referenceCode: order.referenceCode,
        fromWave: prevWave,
        toWave: order.search.wave,
        announcement: `Pedido ${order.referenceCode}: búsqueda ${String(order.search.wave)} de ${String(order.search.maxWaves)}, radio ${radiusLabel}`,
      });
    }
  }
  return changes;
}

export function hasActiveWaveCountdown(
  orders: ReadonlyArray<{ status: string; search?: OrderSearchStatus | undefined }>,
  selectedOrder: { status: string; search?: OrderSearchStatus | undefined } | null,
): boolean {
  if (
    selectedOrder?.status === "SEEKING_COURIER" &&
    selectedOrder.search &&
    (selectedOrder.search.nextWaveAt !== null || selectedOrder.search.expiresAt !== null)
  ) {
    return true;
  }
  return orders.some(
    (order) =>
      order.status === "SEEKING_COURIER" &&
      order.search !== undefined &&
      (order.search.nextWaveAt !== null || order.search.expiresAt !== null),
  );
}

export type RepublishOrderSource = {
  foodAmountCop?: number | null | undefined;
  deliveryFeeCop?: number | null | undefined;
  paymentMethod?: string | null | undefined;
  customerName?: string | null | undefined;
  customerPhone?: string | null | undefined;
  dropoffAddress?: string | null | undefined;
};

export type RepublishPrefill = {
  foodAmountCop: string;
  deliveryFeeCop: string;
  paymentMethod: "CASH" | "TRANSFER";
  customerName: string;
  customerPhone: string;
  dropoffAddress: string;
  publishMode: "OPEN";
  /** ORDEN 041: las declaraciones/consentimientos por pedido SIEMPRE quedan sin marcar. */
  customerDataDeclared: false;
  geoConsentChecked: false;
};

function cleanOptionalText(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function cleanOptionalAmount(value: number | null | undefined): string {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? String(Math.trunc(value))
    : "";
}

/**
 * Construye el estado de precarga para «Publicar de nuevo» a partir de `GET /v1/orders/:id`
 * (y campos opcionales del resumen). Si faltan datos, devuelve cadenas vacías sin error.
 * Siempre deja `customerDataDeclared: false` y `geoConsentChecked: false`.
 */
export function buildRepublishPrefill(
  detail: RepublishOrderSource | null | undefined,
  fallback?: RepublishOrderSource | null,
): RepublishPrefill {
  const foodAmount = detail?.foodAmountCop ?? fallback?.foodAmountCop;
  const deliveryFee = detail?.deliveryFeeCop ?? fallback?.deliveryFeeCop;
  const rawPayment = detail?.paymentMethod ?? fallback?.paymentMethod;
  const customerName =
    cleanOptionalText(detail?.customerName) || cleanOptionalText(fallback?.customerName);
  const customerPhone =
    cleanOptionalText(detail?.customerPhone) || cleanOptionalText(fallback?.customerPhone);
  const dropoffAddress =
    cleanOptionalText(detail?.dropoffAddress) || cleanOptionalText(fallback?.dropoffAddress);

  return {
    foodAmountCop: cleanOptionalAmount(foodAmount),
    deliveryFeeCop: cleanOptionalAmount(deliveryFee),
    paymentMethod: rawPayment === "TRANSFER" ? "TRANSFER" : "CASH",
    customerName,
    customerPhone,
    dropoffAddress,
    publishMode: "OPEN",
    customerDataDeclared: false,
    geoConsentChecked: false,
  };
}
