-- ORDEN 061 (2/2): columnas nulables en vehicles para BICYCLE/ELECTRIC, CHECKs de coherencia
-- por tipo de vehículo y radio tope para vehículos no motorizados en operations_policies.

ALTER TABLE "vehicles"
  ALTER COLUMN "plate" DROP NOT NULL,
  ALTER COLUMN "soatExpiresOn" DROP NOT NULL,
  ALTER COLUMN "techExpiresOn" DROP NOT NULL;

-- Coherencia por tipo de vehículo:
-- * MOTORCYCLE exige placa, SOAT y tecnomecánica NOT NULL.
-- * BICYCLE y ELECTRIC exigen placa, SOAT y tecnomecánica NULL.
-- El índice UNIQUE existente vehicles_plate_key mantiene unicidad para toda placa no nula
-- y permite múltiples NULL (vehículos sin placa) en PostgreSQL.
ALTER TABLE "vehicles"
  ADD CONSTRAINT "vehicles_type_fields_check" CHECK (
    (
      "type" = 'MOTORCYCLE'
      AND "plate" IS NOT NULL
      AND "soatExpiresOn" IS NOT NULL
      AND "techExpiresOn" IS NOT NULL
    )
    OR (
      "type" <> 'MOTORCYCLE'
      AND "plate" IS NULL
      AND "soatExpiresOn" IS NULL
      AND "techExpiresOn" IS NULL
    )
  );

-- Radio tope de oferta para vehículos no motorizados (bicicleta y eléctrico).
-- Valor de fábrica PROPUESTO (2500 m, a confirmar por el propietario).
ALTER TABLE "operations_policies"
  ADD COLUMN IF NOT EXISTS "nonMotorOfferRadiusMeters" INTEGER NOT NULL DEFAULT 2500;

ALTER TABLE "operations_policies"
  ADD CONSTRAINT "operations_policies_non_motor_radius_check" CHECK (
    "nonMotorOfferRadiusMeters" > 0
  );
