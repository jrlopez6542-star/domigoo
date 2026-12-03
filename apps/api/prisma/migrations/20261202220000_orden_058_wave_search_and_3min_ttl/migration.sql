-- ORDEN 058: búsqueda por oleadas cuando no hay domiciliario elegible + oferta de 3 minutos.
-- Migración aditiva y no destructiva sobre operations_policies y orders.

ALTER TABLE "operations_policies"
  ADD COLUMN "waveIntervalSeconds" INTEGER NOT NULL DEFAULT 180,
  ADD COLUMN "radiusGrowthMeters" INTEGER NOT NULL DEFAULT 1500,
  ADD COLUMN "maxRadiusMeters" INTEGER NOT NULL DEFAULT 8000;

-- Garantizar que cualquier fila existente con offerRadiusMeters > 8000 cumpla el CHECK.
UPDATE "operations_policies"
SET "maxRadiusMeters" = GREATEST("maxRadiusMeters", "offerRadiusMeters");

ALTER TABLE "operations_policies"
  ADD CONSTRAINT "operations_policies_wave_params_check"
  CHECK (
    "waveIntervalSeconds" > 0
    AND "radiusGrowthMeters" > 0
    AND "maxRadiusMeters" > 0
    AND "maxRadiusMeters" >= "offerRadiusMeters"
  );

-- Actualizar a 180/180/900 SOLO filas que conserven exactamente los valores de fábrica anteriores
-- (Tocancipá 5000/120/120/600/5/120 o Staging 3000/120/120/600/4/120), sin tocar políticas
-- personalizadas por administración.
UPDATE "operations_policies"
SET "directOfferTtlSeconds" = 180,
    "openOfferTtlSeconds" = 180,
    "seekingTtlSeconds" = 900
WHERE "directOfferTtlSeconds" = 120
  AND "openOfferTtlSeconds" = 120
  AND "seekingTtlSeconds" = 600
  AND (
    ("offerRadiusMeters" = 5000 AND "maxOffersPerWave" = 5 AND "locationFreshnessSeconds" = 120)
    OR ("offerRadiusMeters" = 3000 AND "maxOffersPerWave" = 4 AND "locationFreshnessSeconds" = 120)
  );

ALTER TABLE "orders"
  ADD COLUMN "searchWave" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "nextWaveAt" TIMESTAMPTZ(6);

CREATE INDEX "orders_status_nextWaveAt_idx" ON "orders"("status", "nextWaveAt");
