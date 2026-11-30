-- ORDEN 028 (D13 opción A): número público de WhatsApp por sucursal para el directorio.
ALTER TABLE "branches"
  ADD COLUMN IF NOT EXISTS "publicPhone" VARCHAR(20);
