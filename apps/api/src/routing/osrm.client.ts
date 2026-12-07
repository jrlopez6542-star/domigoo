import { Inject, Injectable, Logger, Optional } from "@nestjs/common";

/** Perfiles OSRM preparados por infra/osrm/prepare-osrm.sh. */
export type RoutingProfile = "car" | "bicycle";
export type LngLat = readonly [longitude: number, latitude: number];

export type OsrmConfig = {
  /** Servidor osrm-routed con el perfil car (motos). Null: enrutamiento desactivado. */
  readonly carUrl: string | null;
  /** Servidor con el perfil bicycle (bicicletas y eléctricos). Si falta se usa carUrl. */
  readonly bicycleUrl: string | null;
  readonly timeoutMs: number;
};

export type StreetRoute = {
  readonly distanceMeters: number;
  readonly durationSeconds: number;
  /** Geometría [lon, lat] de la vía calculada por OSRM; nunca una línea recta inventada. */
  readonly geometry: readonly LngLat[];
};

export type FetchLike = (
  input: string,
  init: { signal: AbortSignal; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json: () => Promise<unknown> }>;

export const OSRM_CONFIG = Symbol("OSRM_CONFIG");
export const OSRM_FETCH = Symbol("OSRM_FETCH");

export const defaultOsrmFetch: FetchLike = (input, init) =>
  fetch(input, { ...init, redirect: "error" });

/** Distancia máxima entre el punto pedido y el punto de la vía donde OSRM lo ubica. */
export const MAX_SNAP_METERS = 500;
const CACHE_TTL_MS = 30_000;
const CACHE_MAX = 500;
const TOCANCIPA_REGION = { minLon: -74.3, maxLon: -73.6, minLat: 4.6, maxLat: 5.4 };

function readServiceUrl(raw: string | undefined, name: string): string | null {
  const value = raw?.trim() ?? "";
  if (value === "") return null;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${name} debe ser una URL http(s) válida`);
  }
  if (
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.search !== "" ||
    url.hash !== ""
  ) {
    throw new Error(`${name} debe ser http(s) sin credenciales, consulta ni fragmento`);
  }
  return url.origin + url.pathname.replace(/\/+$/, "");
}

export function readOsrmConfig(env: NodeJS.ProcessEnv): OsrmConfig {
  const carUrl = readServiceUrl(env["OSRM_URL"], "OSRM_URL");
  const bicycleUrl = readServiceUrl(env["OSRM_BICYCLE_URL"], "OSRM_BICYCLE_URL");
  const rawTimeout = env["OSRM_TIMEOUT_MS"]?.trim() ?? "";
  const timeoutMs = rawTimeout === "" ? 2500 : Number(rawTimeout);
  if (!Number.isInteger(timeoutMs) || timeoutMs < 200 || timeoutMs > 15_000) {
    throw new Error("OSRM_TIMEOUT_MS debe ser un entero entre 200 y 15000");
  }
  return { carUrl, bicycleUrl, timeoutMs };
}

function isPoint(point: LngLat): boolean {
  const [lon, lat] = point;
  return (
    Number.isFinite(lon) &&
    Number.isFinite(lat) &&
    lon >= TOCANCIPA_REGION.minLon &&
    lon <= TOCANCIPA_REGION.maxLon &&
    lat >= TOCANCIPA_REGION.minLat &&
    lat <= TOCANCIPA_REGION.maxLat
  );
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Valida la respuesta /route de OSRM. Devuelve null si no hay ruta por vías. */
export function parseOsrmRoute(payload: unknown): StreetRoute | null {
  const body = asRecord(payload);
  if (body?.["code"] !== "Ok") return null;
  const waypoints = body["waypoints"];
  if (!Array.isArray(waypoints) || waypoints.length !== 2) return null;
  for (const waypoint of waypoints) {
    const snapped = asRecord(waypoint)?.["distance"];
    if (typeof snapped !== "number" || !Number.isFinite(snapped) || snapped > MAX_SNAP_METERS) {
      return null;
    }
  }
  const routes = body["routes"];
  const route = Array.isArray(routes) ? asRecord(routes[0]) : null;
  const distance = route?.["distance"];
  const duration = route?.["duration"];
  const geometry = asRecord(route?.["geometry"]);
  const coordinates = geometry?.["coordinates"];
  if (
    typeof distance !== "number" ||
    typeof duration !== "number" ||
    !Number.isFinite(distance) ||
    !Number.isFinite(duration) ||
    distance < 0 ||
    duration < 0 ||
    geometry?.["type"] !== "LineString" ||
    !Array.isArray(coordinates) ||
    coordinates.length < 2 ||
    coordinates.length > 5000
  ) {
    return null;
  }
  const line: LngLat[] = [];
  for (const pair of coordinates) {
    if (
      !Array.isArray(pair) ||
      pair.length < 2 ||
      typeof pair[0] !== "number" ||
      typeof pair[1] !== "number" ||
      !isPoint([pair[0], pair[1]])
    ) {
      return null;
    }
    line.push([Number(pair[0].toFixed(6)), Number(pair[1].toFixed(6))]);
  }
  return {
    distanceMeters: Math.round(distance),
    durationSeconds: Math.round(duration),
    geometry: line,
  };
}

@Injectable()
export class OsrmClient {
  private readonly logger = new Logger("OsrmClient");
  private readonly cache = new Map<string, { at: number; route: StreetRoute | null }>();
  private readonly fetchImpl: FetchLike;

  constructor(
    @Inject(OSRM_CONFIG) private readonly config: OsrmConfig,
    @Optional() @Inject(OSRM_FETCH) fetchImpl?: FetchLike,
  ) {
    this.fetchImpl = fetchImpl ?? defaultOsrmFetch;
  }

  get enabled(): boolean {
    return this.config.carUrl !== null;
  }

  private baseFor(profile: RoutingProfile): string | null {
    return profile === "bicycle"
      ? (this.config.bicycleUrl ?? this.config.carUrl)
      : this.config.carUrl;
  }

  /** Ruta por calles entre dos puntos, o null (sin servidor, sin ruta, error o tiempo agotado). */
  async route(profile: RoutingProfile, from: LngLat, to: LngLat): Promise<StreetRoute | null> {
    const base = this.baseFor(profile);
    if (base === null || !isPoint(from) || !isPoint(to)) return null;
    const pair = `${from[0].toFixed(5)},${from[1].toFixed(5)};${to[0].toFixed(5)},${to[1].toFixed(5)}`;
    const key = `${profile}|${pair}`;
    const now = Date.now();
    const cached = this.cache.get(key);
    if (cached !== undefined && now - cached.at < CACHE_TTL_MS) return cached.route;

    const osrmProfile = profile === "bicycle" ? "cycling" : "driving";
    const url = `${base}/route/v1/${osrmProfile}/${pair}?overview=full&geometries=geojson&alternatives=false&steps=false`;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, this.config.timeoutMs);
    let route: StreetRoute | null;
    try {
      const response = await this.fetchImpl(url, {
        signal: controller.signal,
        headers: { accept: "application/json" },
      });
      // OSRM responde 400 con code NoRoute/NoSegment; también es "sin ruta".
      route = response.ok || response.status === 400 ? parseOsrmRoute(await response.json()) : null;
      if (!response.ok && response.status !== 400) {
        this.logger.warn(`OSRM respondió ${String(response.status)}`);
      }
    } catch (error) {
      const name = error instanceof Error ? error.name : "UnknownError";
      this.logger.warn(`OSRM no disponible (${name})`);
      return null;
    } finally {
      clearTimeout(timer);
    }
    if (this.cache.size >= CACHE_MAX) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { at: now, route });
    return route;
  }
}
