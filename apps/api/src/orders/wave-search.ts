// ORDEN 058: cálculos puros para búsqueda abierta por oleadas (radio, tope y contrato de estado).

export const DEFAULT_WAVE_INTERVAL_SECONDS = 180;
export const DEFAULT_RADIUS_GROWTH_METERS = 1500;
export const DEFAULT_MAX_RADIUS_METERS = 8000;
export const DEFAULT_OFFER_RADIUS_METERS = 5000;
export const DEFAULT_NON_MOTOR_OFFER_RADIUS_METERS = 2500;
export const DEFAULT_SEEKING_TTL_SECONDS = 900;

export type OrderSearchStatus = {
  wave: number;
  maxWaves: number;
  currentRadiusMeters: number;
  nextWaveAt: string | null;
  expiresAt: string | null;
  offersPending: number;
};

/**
 * Número máximo de oleadas que caben en la ventana de búsqueda.
 * Con seekingTtlSeconds=900 y waveIntervalSeconds=180 -> 5 oleadas (0, 3, 6, 9, 12 min).
 */
export function computeMaxWaves(seekingTtlSeconds: number, waveIntervalSeconds: number): number {
  if (
    !Number.isFinite(seekingTtlSeconds) ||
    !Number.isFinite(waveIntervalSeconds) ||
    seekingTtlSeconds <= 0 ||
    waveIntervalSeconds <= 0
  ) {
    return 1;
  }
  return Math.max(1, Math.ceil(seekingTtlSeconds / waveIntervalSeconds));
}

/**
 * Radio efectivo de una oleada 1-indexada:
 * - Oleada 1: offerRadiusMeters (p. ej. 5000 m)
 * - Oleada 2: min(offerRadiusMeters + radiusGrowthMeters, maxRadiusMeters) (p. ej. 6500 m)
 * - Oleada 3+: min(offerRadiusMeters + radiusGrowthMeters * (wave - 1), maxRadiusMeters) (tope 8000 m)
 */
export function computeWaveRadius(
  offerRadiusMeters: number,
  radiusGrowthMeters: number,
  maxRadiusMeters: number,
  wave: number,
): number {
  const effectiveWave = Math.max(1, Math.trunc(wave));
  const cap = Math.max(maxRadiusMeters, offerRadiusMeters);
  const raw = offerRadiusMeters + radiusGrowthMeters * (effectiveWave - 1);
  return Math.min(raw, cap);
}

/**
 * Instante de la siguiente oleada; devuelve null si caería en o después de `seekingExpiresAt`.
 */
export function computeNextWaveAt(
  now: Date,
  seekingExpiresAt: Date,
  waveIntervalSeconds: number,
): Date | null {
  if (!Number.isFinite(waveIntervalSeconds) || waveIntervalSeconds <= 0) {
    return null;
  }
  const candidate = new Date(now.getTime() + waveIntervalSeconds * 1000);
  if (candidate.getTime() >= seekingExpiresAt.getTime()) {
    return null;
  }
  return candidate;
}

function toIsoOrNull(value: Date | string | null | undefined): string | null {
  if (value === null || value === undefined) {
    return null;
  }
  return value instanceof Date ? value.toISOString() : value;
}

export function buildOrderSearchStatus(input: {
  dispatchMode: string | null | undefined;
  searchWave: number | null | undefined;
  nextWaveAt: Date | string | null | undefined;
  seekingExpiresAt: Date | string | null | undefined;
  offerRadiusMeters: number | null | undefined;
  radiusGrowthMeters: number | null | undefined;
  maxRadiusMeters: number | null | undefined;
  waveIntervalSeconds: number | null | undefined;
  seekingTtlSeconds: number | null | undefined;
  offersPending: number | string | null | undefined;
}): OrderSearchStatus {
  const offerRadius = input.offerRadiusMeters ?? DEFAULT_OFFER_RADIUS_METERS;
  const radiusGrowth = input.radiusGrowthMeters ?? DEFAULT_RADIUS_GROWTH_METERS;
  const maxRadius = Math.max(input.maxRadiusMeters ?? DEFAULT_MAX_RADIUS_METERS, offerRadius);
  const waveInterval = input.waveIntervalSeconds ?? DEFAULT_WAVE_INTERVAL_SECONDS;
  const seekingTtl = input.seekingTtlSeconds ?? DEFAULT_SEEKING_TTL_SECONDS;
  const isOpen = input.dispatchMode !== "DIRECT";
  const wave = Math.max(1, Math.trunc(input.searchWave ?? 1));
  const maxWaves = isOpen ? computeMaxWaves(seekingTtl, waveInterval) : 1;
  const currentRadiusMeters = isOpen
    ? computeWaveRadius(offerRadius, radiusGrowth, maxRadius, wave)
    : offerRadius;
  const pendingCount = Number(input.offersPending ?? 0);

  return {
    wave,
    maxWaves,
    currentRadiusMeters,
    nextWaveAt: isOpen ? toIsoOrNull(input.nextWaveAt) : null,
    expiresAt: toIsoOrNull(input.seekingExpiresAt),
    offersPending: Number.isFinite(pendingCount) && pendingCount > 0 ? Math.trunc(pendingCount) : 0,
  };
}
