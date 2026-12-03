-- Cuenta de operaciones exclusivamente para el job efímero de Playwright.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'domigoo' OR current_user <> 'domigoo' OR
     current_setting('domigoo.fixture_scope', true) IS DISTINCT FROM 'github-actions-playwright' THEN
    RAISE EXCEPTION 'Fixture de operaciones fuera de la base EFÍMERA de GitHub Actions';
  END IF;

  INSERT INTO users (id, email, "passwordHash", status, "createdAt", "updatedAt")
  SELECT gen_random_uuid(), 'operations-ci@example.com', u."passwordHash", 'ACTIVE', now(), now()
  FROM users u JOIN admin_profiles ap ON ap."userId" = u.id
  WHERE u.email = 'reviewer-staging@example.com' AND ap.role = 'REVIEWER';

  IF NOT FOUND THEN
    RAISE EXCEPTION 'No se encontró el revisor sintético de staging';
  END IF;

  INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
  SELECT id, 'Operaciones CI', 'OPERATIONS', now(), now()
  FROM users WHERE email = 'operations-ci@example.com';
END $$;
COMMIT;
