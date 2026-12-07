-- LEGAL-FINAL-002 B05: categoría declarada para revisión; nunca acredita conformidad.
-- NULL mantiene los eléctricos históricos sin clasificar ni habilitarlos comercialmente.
ALTER TABLE "vehicles" ADD COLUMN "declaredElectricCategory" VARCHAR(32);

ALTER TABLE "vehicles" ADD CONSTRAINT "vehicles_declared_electric_category_check" CHECK (
  "declaredElectricCategory" IS NULL OR (
    "type" = 'ELECTRIC'
    AND "declaredElectricCategory" IN ('ELECTRIC_BICYCLE', 'ELECTRIC_KICKSCOOTER', 'ELECTRIC_MOPED', 'OTHER_ELECTRIC')
  )
);
