-- L4-B (ORDEN 041, 042 y 044). Migración ADITIVA y no destructiva:
-- - un valor nuevo en el enum ConsentPurpose (044: transmisión internacional como finalidad separada);
-- - un enum nuevo y dos tablas nuevas de evidencia (041 y 042).
-- No reescribe, borra ni publica filas existentes y no siembra textos legales.
-- Efecto en datos existentes: los números públicos de WhatsApp ya guardados en branches."publicPhone"
-- se conservan, pero el directorio público solo muestra los que tengan una autorización activa (042).
-- Ningún dato se elimina.

-- ORDEN 044
ALTER TYPE "ConsentPurpose" ADD VALUE IF NOT EXISTS 'INTERNATIONAL_TRANSMISSION';

-- ORDEN 041
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'CustomerNoticeChannel') THEN
    CREATE TYPE "CustomerNoticeChannel" AS ENUM ('WHATSAPP');
  END IF;
END
$$;

CREATE TABLE IF NOT EXISTS "order_customer_data_declarations" (
    "id" UUID NOT NULL,
    "orderId" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "declaredById" UUID NOT NULL,
    "noticeLegalDocumentId" UUID,
    "statementVersion" VARCHAR(40) NOT NULL,
    "channel" "CustomerNoticeChannel" NOT NULL DEFAULT 'WHATSAPP',
    "declaredAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" VARCHAR(45),
    "userAgent" VARCHAR(255),

    CONSTRAINT "order_customer_data_declarations_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "order_customer_data_declarations_orderId_key"
  ON "order_customer_data_declarations"("orderId");
CREATE INDEX IF NOT EXISTS "order_customer_data_declarations_declaredById_idx"
  ON "order_customer_data_declarations"("declaredById");

ALTER TABLE "order_customer_data_declarations"
  ADD CONSTRAINT "order_customer_data_declarations_orderId_fkey"
  FOREIGN KEY ("orderId") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "order_customer_data_declarations"
  ADD CONSTRAINT "order_customer_data_declarations_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_customer_data_declarations"
  ADD CONSTRAINT "order_customer_data_declarations_declaredById_fkey"
  FOREIGN KEY ("declaredById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "order_customer_data_declarations"
  ADD CONSTRAINT "order_customer_data_declarations_noticeLegalDocumentId_fkey"
  FOREIGN KEY ("noticeLegalDocumentId") REFERENCES "legal_documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Evidencia inmutable: no se permite UPDATE. (El DELETE solo ocurre en cascada si se borra el
-- pedido, cosa que el código de la aplicación no hace.)
CREATE OR REPLACE FUNCTION order_customer_data_declarations_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'order_customer_data_declarations es inmutable: no se permite %', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS order_customer_data_declarations_no_update ON order_customer_data_declarations;
CREATE TRIGGER order_customer_data_declarations_no_update
  BEFORE UPDATE ON order_customer_data_declarations
  FOR EACH ROW EXECUTE FUNCTION order_customer_data_declarations_immutable();

-- ORDEN 042
CREATE TABLE IF NOT EXISTS "branch_public_phone_authorizations" (
    "id" UUID NOT NULL,
    "branchId" UUID NOT NULL,
    "phoneE164" VARCHAR(20) NOT NULL,
    "statementVersion" VARCHAR(40) NOT NULL,
    "grantedById" UUID NOT NULL,
    "grantedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMPTZ(6),
    "revokedById" UUID,
    "ip" VARCHAR(45),
    "userAgent" VARCHAR(255),

    CONSTRAINT "branch_public_phone_authorizations_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "branch_public_phone_authorizations_branchId_revokedAt_idx"
  ON "branch_public_phone_authorizations"("branchId", "revokedAt");

ALTER TABLE "branch_public_phone_authorizations"
  ADD CONSTRAINT "branch_public_phone_authorizations_branchId_fkey"
  FOREIGN KEY ("branchId") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_public_phone_authorizations"
  ADD CONSTRAINT "branch_public_phone_authorizations_grantedById_fkey"
  FOREIGN KEY ("grantedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "branch_public_phone_authorizations"
  ADD CONSTRAINT "branch_public_phone_authorizations_revokedById_fkey"
  FOREIGN KEY ("revokedById") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Solo se permite revocar (revokedAt y revokedById de NULL a un valor). Nada más cambia.
CREATE OR REPLACE FUNCTION branch_public_phone_authorizations_guard() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."revokedAt" IS NULL
     AND NEW."revokedAt" IS NOT NULL
     AND NEW."id" IS NOT DISTINCT FROM OLD."id"
     AND NEW."branchId" IS NOT DISTINCT FROM OLD."branchId"
     AND NEW."phoneE164" IS NOT DISTINCT FROM OLD."phoneE164"
     AND NEW."statementVersion" IS NOT DISTINCT FROM OLD."statementVersion"
     AND NEW."grantedById" IS NOT DISTINCT FROM OLD."grantedById"
     AND NEW."grantedAt" IS NOT DISTINCT FROM OLD."grantedAt"
     AND NEW."ip" IS NOT DISTINCT FROM OLD."ip"
     AND NEW."userAgent" IS NOT DISTINCT FROM OLD."userAgent"
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'branch_public_phone_authorizations: solo se permite revocar una autorización activa';
END;
$$;

DROP TRIGGER IF EXISTS branch_public_phone_authorizations_revoke_only ON branch_public_phone_authorizations;
CREATE TRIGGER branch_public_phone_authorizations_revoke_only
  BEFORE UPDATE ON branch_public_phone_authorizations
  FOR EACH ROW EXECUTE FUNCTION branch_public_phone_authorizations_guard();
