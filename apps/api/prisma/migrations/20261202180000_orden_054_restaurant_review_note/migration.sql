-- ORDEN 054: motivo de devolución administrativa al regresar un restaurante de PENDING_REVIEW a DRAFT.
-- Migración aditiva y no destructiva: no modifica ni elimina filas existentes.
ALTER TABLE "restaurants" ADD COLUMN "reviewNote" VARCHAR(300);
