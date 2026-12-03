import { isInsideBounds, type MapPoint } from "./tocancipa";

export type LiveTrackingState = {
  status: string;
  state: "NOT_STARTED" | "LIVE" | "STALE" | "UNAVAILABLE";
  point: MapPoint | null;
  ageSeconds: number;
};

export function readLiveTracking(raw: unknown, inside = isInsideBounds): LiveTrackingState | null {
  if (
    typeof raw !== "object" ||
    raw === null ||
    !("status" in raw) ||
    typeof raw.status !== "string"
  )
    return null;
  const { status } = raw;
  const record = raw as Record<string, unknown>;
  if (status !== "PICKED_UP" && status !== "AT_DROPOFF") {
    return { status, state: "NOT_STARTED", point: null, ageSeconds: 0 };
  }
  const state = record["locationState"];
  const value = record["courierLocation"];
  if ((state === "LIVE" || state === "STALE") && typeof value === "object" && value !== null) {
    const reading = value as Record<string, unknown>;
    const { latitude, longitude, ageSeconds } = reading;
    if (
      typeof latitude === "number" &&
      typeof longitude === "number" &&
      typeof ageSeconds === "number" &&
      Number.isFinite(ageSeconds) &&
      ageSeconds >= 0 &&
      ageSeconds <= 900
    ) {
      const point = { lat: latitude, lng: longitude };
      if (inside(point)) return { status, state, point, ageSeconds };
    }
  }
  return { status, state: "UNAVAILABLE", point: null, ageSeconds: 0 };
}

export function liveTrackingMessage(state: LiveTrackingState): string {
  switch (state.state) {
    case "NOT_STARTED":
      return "Verás al domiciliario en el mapa cuando recoja tu pedido.";
    case "LIVE":
      return `Ubicación aproximada · actualizada hace ${String(Math.floor(state.ageSeconds))} s`;
    case "STALE":
      return `Última ubicación hace ${String(Math.max(1, Math.floor(state.ageSeconds / 60)))} min. Puede estar desactualizada.`;
    case "UNAVAILABLE":
      return "No podemos mostrar la ubicación ahora. Tu pedido sigue en camino.";
  }
}
