-- ORDEN 055: obliga al usuario a cambiar su contraseña tras un restablecimiento administrativo.
ALTER TABLE "users"
  ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT false;
