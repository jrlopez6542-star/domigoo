-- Solo para la base efímera PostGIS del job de Playwright; no se usa en migraciones ni despliegues.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'domigoo' OR current_user <> 'domigoo' OR
     current_setting('domigoo.fixture_scope', true) IS DISTINCT FROM 'github-actions-playwright' THEN
    RAISE EXCEPTION 'Fixture de registro fuera de la base EFÍMERA de GitHub Actions';
  END IF;
END $$;

WITH fixture(kind, content) AS (
  VALUES
    ('TERMS', 'Términos sintéticos: solo prueba automatizada de registro.'),
    ('TERMS_RESTAURANT', E'# Términos de prueba para restaurante\n\n| Aspecto | Valor |\n| --- | --- |\n| Alcance | Solo CI |'),
    ('TERMS_COURIER', 'Términos de prueba para domiciliario.'),
    ('DATA_PROCESSING_AUTH', 'Autorización sintética de tratamiento.'),
    ('PRIVACY_NOTICE', 'Aviso sintético: solo prueba automatizada de registro.'),
    ('DOCUMENT_PROCESSING', 'Autorización sintética: solo prueba automatizada de registro.')
)
INSERT INTO legal_documents (id, kind, version, content, "contentHash", status, "publishedAt", "effectiveFrom")
SELECT gen_random_uuid(), kind::"LegalDocumentKind", 'ci-registration-v1', content,
       encode(sha256(convert_to(content, 'UTF8')), 'hex'),
       'PUBLISHED'::"LegalDocumentStatus", now(), now()
FROM fixture
ON CONFLICT (kind, version) DO NOTHING;
COMMIT;
