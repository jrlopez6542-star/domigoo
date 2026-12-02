-- ORDEN 040 (L4-A): la tarifa publicada es el valor MÍNIMO del domicilio. El restaurante registra el
-- valor acordado (>= mínimo) y queda constancia de quién y cuándo. Es solo un registro: DOMIGOO no
-- cobra ni recauda el domicilio.
-- Migración aditiva y no destructiva: dos columnas nulas. No reescribe filas existentes; los pedidos
-- anteriores quedan sin constancia (NULL), lo que es verdad: no se registró entonces.
ALTER TABLE "orders"
  ADD COLUMN IF NOT EXISTS "deliveryFeeSetById" UUID,
  ADD COLUMN IF NOT EXISTS "deliveryFeeSetAt" TIMESTAMPTZ(6);

ALTER TABLE "orders"
  ADD CONSTRAINT "orders_deliveryFeeSetById_fkey"
  FOREIGN KEY ("deliveryFeeSetById") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
