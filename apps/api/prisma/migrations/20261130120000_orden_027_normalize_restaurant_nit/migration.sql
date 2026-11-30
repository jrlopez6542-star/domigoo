-- ORDEN 027: normalización canónica de restaurants.nit (solo dígitos, conservando dígito de verificación).
-- Política segura con los datos: valida integridad y unicidad ANTES de modificar cualquier fila.
-- Si existen valores inválidos o duplicados al normalizar, aborta con RAISE EXCEPTION sin modificar ni borrar datos.

DO $$
DECLARE
  invalid_count INTEGER;
  conflicting_nits TEXT;
BEGIN
  SELECT count(*)
  INTO invalid_count
  FROM "restaurants"
  WHERE regexp_replace("nit", '[[:space:].-]+', '', 'g') !~ '^[0-9]{5,20}$';

  IF invalid_count > 0 THEN
    RAISE EXCEPTION
      'No se puede normalizar restaurants.nit: existen % fila(s) con NIT inválido tras quitar puntos, guiones y espacios (se requieren 5 a 20 dígitos). No se modificó ningún dato.',
      invalid_count;
  END IF;

  SELECT string_agg(norm_nit, ', ' ORDER BY norm_nit)
  INTO conflicting_nits
  FROM (
    SELECT regexp_replace("nit", '[[:space:].-]+', '', 'g') AS norm_nit
    FROM "restaurants"
    GROUP BY 1
    HAVING count(*) > 1
  ) conflicts;

  IF conflicting_nits IS NOT NULL THEN
    RAISE EXCEPTION
      'No se puede normalizar restaurants.nit por NIT duplicados tras normalizar: %. Corrige los conflictos manualmente antes de migrar; no se modificó ningún dato.',
      conflicting_nits;
  END IF;
END $$;

UPDATE "restaurants"
SET "nit" = regexp_replace("nit", '[[:space:].-]+', '', 'g')
WHERE "nit" <> regexp_replace("nit", '[[:space:].-]+', '', 'g');

ALTER TABLE "restaurants"
  DROP CONSTRAINT IF EXISTS "restaurants_nit_digits_check",
  ADD CONSTRAINT "restaurants_nit_digits_check"
    CHECK ("nit" ~ '^[0-9]{5,20}$');
