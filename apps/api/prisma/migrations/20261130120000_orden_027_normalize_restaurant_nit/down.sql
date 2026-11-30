-- Reversión segura de 20261130120000_orden_027_normalize_restaurant_nit.
-- Elimina el CHECK de solo dígitos sobre restaurants.nit (conservando los valores normalizados sin pérdida de datos).

ALTER TABLE "restaurants"
  DROP CONSTRAINT IF EXISTS "restaurants_nit_digits_check";
