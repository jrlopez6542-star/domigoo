-- ORDEN 036 + 036b (D19 P1 + P5): tipos legales separados, ciclo de vida DRAFT/PUBLISHED/RETIRED,
-- vigencia por effectiveFrom y ajuste mínimo del trigger de inmutabilidad en legal_documents.
-- Migración aditiva: toda fila heredada queda en DRAFT con effectiveFrom NULL (nunca publicada
-- automáticamente) y la columna status toma DEFAULT 'DRAFT'. NO siembra textos legales.

ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'TERMS_RESTAURANT';
ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'TERMS_COURIER';
ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'MARKETING_CONSENT';
ALTER TYPE "LegalDocumentKind" ADD VALUE IF NOT EXISTS 'ORDER_CONTACT_NOTICE';

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'LegalDocumentStatus') THEN
    CREATE TYPE "LegalDocumentStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED');
  END IF;
END
$$;

ALTER TABLE "legal_documents"
  ADD COLUMN IF NOT EXISTS "status" "LegalDocumentStatus" NOT NULL DEFAULT 'DRAFT',
  ADD COLUMN IF NOT EXISTS "effectiveFrom" TIMESTAMPTZ(6);

ALTER TABLE "legal_documents"
  ALTER COLUMN "status" SET DEFAULT 'DRAFT'::"LegalDocumentStatus";

CREATE OR REPLACE FUNCTION legal_documents_immutable() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'legal_documents es inmutable: no se permite DELETE sobre versiones legales';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    -- Ajuste mínimo P5: un DRAFT puede pasar a PUBLISHED una sola vez sin alterar contenido/hash/versión/tipo.
    IF OLD."status" = 'DRAFT'::"LegalDocumentStatus"
       AND NEW."status" = 'PUBLISHED'::"LegalDocumentStatus"
       AND NEW."id" IS NOT DISTINCT FROM OLD."id"
       AND NEW."kind" IS NOT DISTINCT FROM OLD."kind"
       AND NEW."version" IS NOT DISTINCT FROM OLD."version"
       AND NEW."contentHash" IS NOT DISTINCT FROM OLD."contentHash"
       AND NEW."content" IS NOT DISTINCT FROM OLD."content"
       AND NEW."effectiveFrom" IS NOT NULL
    THEN
      RETURN NEW;
    END IF;

    -- Un DRAFT heredado o descartado puede pasar a RETIRED sin alterar contenido/hash/versión/tipo/fechas.
    IF OLD."status" = 'DRAFT'::"LegalDocumentStatus"
       AND NEW."status" = 'RETIRED'::"LegalDocumentStatus"
       AND NEW."id" IS NOT DISTINCT FROM OLD."id"
       AND NEW."kind" IS NOT DISTINCT FROM OLD."kind"
       AND NEW."version" IS NOT DISTINCT FROM OLD."version"
       AND NEW."contentHash" IS NOT DISTINCT FROM OLD."contentHash"
       AND NEW."content" IS NOT DISTINCT FROM OLD."content"
       AND NEW."publishedAt" IS NOT DISTINCT FROM OLD."publishedAt"
       AND NEW."effectiveFrom" IS NOT DISTINCT FROM OLD."effectiveFrom"
    THEN
      RETURN NEW;
    END IF;

    -- Un PUBLISHED puede pasar a RETIRED sin alterar contenido/hash/versión/tipo/fechas.
    IF OLD."status" = 'PUBLISHED'::"LegalDocumentStatus"
       AND NEW."status" = 'RETIRED'::"LegalDocumentStatus"
       AND NEW."id" IS NOT DISTINCT FROM OLD."id"
       AND NEW."kind" IS NOT DISTINCT FROM OLD."kind"
       AND NEW."version" IS NOT DISTINCT FROM OLD."version"
       AND NEW."contentHash" IS NOT DISTINCT FROM OLD."contentHash"
       AND NEW."content" IS NOT DISTINCT FROM OLD."content"
       AND NEW."publishedAt" IS NOT DISTINCT FROM OLD."publishedAt"
       AND NEW."effectiveFrom" IS NOT DISTINCT FROM OLD."effectiveFrom"
    THEN
      RETURN NEW;
    END IF;

    RAISE EXCEPTION 'legal_documents es inmutable: no se permite % sobre versiones publicadas', TG_OP;
  END IF;

  RAISE EXCEPTION 'legal_documents es inmutable: operación no permitida (%)', TG_OP;
END;
$$;

DROP TRIGGER IF EXISTS legal_documents_no_mutate ON legal_documents;
CREATE TRIGGER legal_documents_no_mutate
  BEFORE UPDATE OR DELETE ON legal_documents
  FOR EACH ROW EXECUTE FUNCTION legal_documents_immutable();

CREATE OR REPLACE FUNCTION legal_documents_default_effective_from() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."status" = 'PUBLISHED'::"LegalDocumentStatus" AND NEW."effectiveFrom" IS NULL THEN
    NEW."effectiveFrom" := NEW."publishedAt";
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS legal_documents_set_effective_from ON legal_documents;
CREATE TRIGGER legal_documents_set_effective_from
  BEFORE INSERT ON legal_documents
  FOR EACH ROW EXECUTE FUNCTION legal_documents_default_effective_from();

CREATE INDEX IF NOT EXISTS "legal_documents_kind_status_effectiveFrom_idx"
  ON "legal_documents" ("kind", "status", "effectiveFrom");
