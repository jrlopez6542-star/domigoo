DO $$
DECLARE
  table_count integer;
  gist_count integer;
  accepted_unique boolean;
  hardening_cols integer;
  hardening_indexes integer;
  consent_evidence_cols integer;
  consent_evidence_indexes integer;
  order_decl_unique boolean;
  migration_cols integer;
  migration_indexes integer;
  migration_checks integer;
  dentro boolean;
  metros double precision;
BEGIN
  SELECT count(*) INTO table_count
  FROM information_schema.tables
  WHERE table_schema = 'public'
    AND table_type = 'BASE TABLE'
    AND table_name <> 'spatial_ref_sys'
    AND table_name <> '_prisma_migrations';
  IF table_count <> 46 THEN
    RAISE EXCEPTION 'Se esperaban 46 tablas y hay %', table_count;
  END IF;

  SELECT count(*) INTO hardening_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND (
      (table_name = 'stored_objects' AND column_name IN ('key', 'mimeType', 'byteSize', 'sha256', 'data', 'createdAt'))
      OR (table_name = 'rate_limit_buckets' AND column_name IN ('key', 'count', 'windowStart', 'blockedUntil'))
    );
  IF hardening_cols <> 10 THEN
    RAISE EXCEPTION 'Faltan columnas esperadas en stored_objects o rate_limit_buckets (halladas=%)', hardening_cols;
  END IF;

  SELECT count(*) INTO hardening_indexes
  FROM pg_class index_rel
  JOIN pg_index index_def ON index_def.indexrelid = index_rel.oid
  WHERE index_rel.relname IN (
    'stored_objects_pkey',
    'rate_limit_buckets_pkey',
    'rate_limit_buckets_windowStart_idx',
    'rate_limit_buckets_blockedUntil_idx'
  );
  IF hardening_indexes <> 4 THEN
    RAISE EXCEPTION 'Faltan índices esperados en stored_objects o rate_limit_buckets (hallados=%)', hardening_indexes;
  END IF;

  -- L4-B (ORDEN 041, 042 y 044): tablas de evidencia de consentimiento y sus índices exactos.
  SELECT count(*) INTO consent_evidence_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND (
      (table_name = 'order_customer_data_declarations' AND column_name IN (
        'id', 'orderId', 'branchId', 'declaredById', 'noticeLegalDocumentId',
        'statementVersion', 'channel', 'declaredAt', 'ip', 'userAgent'
      ))
      OR (table_name = 'branch_public_phone_authorizations' AND column_name IN (
        'id', 'branchId', 'phoneE164', 'statementVersion', 'grantedById',
        'grantedAt', 'revokedAt', 'revokedById', 'ip', 'userAgent'
      ))
    );
  IF consent_evidence_cols <> 20 THEN
    RAISE EXCEPTION 'Faltan columnas esperadas en order_customer_data_declarations o branch_public_phone_authorizations (halladas=%)', consent_evidence_cols;
  END IF;

  SELECT count(*) INTO consent_evidence_indexes
  FROM pg_class index_rel
  JOIN pg_index index_def ON index_def.indexrelid = index_rel.oid
  WHERE index_rel.relname IN (
    'order_customer_data_declarations_pkey',
    'order_customer_data_declarations_orderId_key',
    'order_customer_data_declarations_declaredById_idx',
    'branch_public_phone_authorizations_pkey',
    'branch_public_phone_authorizations_branchId_revokedAt_idx'
  );
  IF consent_evidence_indexes <> 5 THEN
    RAISE EXCEPTION 'Faltan índices esperados en order_customer_data_declarations o branch_public_phone_authorizations (hallados=%)', consent_evidence_indexes;
  END IF;

  SELECT index_def.indisunique INTO order_decl_unique
  FROM pg_class index_rel
  JOIN pg_index index_def ON index_def.indexrelid = index_rel.oid
  WHERE index_rel.relname = 'order_customer_data_declarations_orderId_key';
  IF order_decl_unique IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'El índice order_customer_data_declarations_orderId_key falta o no es UNIQUE';
  END IF;

  -- Columnas, índices y restricciones clave de migraciones 027, 028, 036, 040, 054, 055 y 058.
  SELECT count(*) INTO migration_cols
  FROM information_schema.columns
  WHERE table_schema = 'public'
    AND (
      (table_name = 'branches' AND column_name IN ('publicPhone'))
      OR (table_name = 'legal_documents' AND column_name IN ('status', 'effectiveFrom'))
      OR (table_name = 'orders' AND column_name IN ('deliveryFeeSetById', 'deliveryFeeSetAt', 'searchWave', 'nextWaveAt'))
      OR (table_name = 'restaurants' AND column_name IN ('reviewNote'))
      OR (table_name = 'users' AND column_name IN ('mustChangePassword'))
      OR (table_name = 'operations_policies' AND column_name IN ('waveIntervalSeconds', 'radiusGrowthMeters', 'maxRadiusMeters'))
    );
  IF migration_cols <> 12 THEN
    RAISE EXCEPTION 'Faltan columnas esperadas de migraciones 028/036/040/054/055/058 (halladas=%)', migration_cols;
  END IF;

  SELECT count(*) INTO migration_indexes
  FROM pg_class index_rel
  JOIN pg_index index_def ON index_def.indexrelid = index_rel.oid
  WHERE index_rel.relname IN (
    'legal_documents_kind_status_effectiveFrom_idx',
    'orders_status_nextWaveAt_idx'
  );
  IF migration_indexes <> 2 THEN
    RAISE EXCEPTION 'Faltan índices esperados de migraciones 036/058 (hallados=%)', migration_indexes;
  END IF;

  SELECT count(*) INTO migration_checks
  FROM pg_constraint con
  JOIN pg_namespace ns ON ns.oid = con.connamespace
  WHERE ns.nspname = 'public'
    AND con.contype = 'c'
    AND con.conname IN (
      'restaurants_nit_digits_check',
      'operations_policies_wave_params_check'
    );
  IF migration_checks <> 2 THEN
    RAISE EXCEPTION 'Faltan restricciones CHECK esperadas de migraciones 027/058 (halladas=%)', migration_checks;
  END IF;

  SELECT count(*) INTO gist_count
  FROM pg_class index_rel
  JOIN pg_am access_method ON access_method.oid = index_rel.relam
  WHERE index_rel.relname IN (
    'branches_location_gist',
    'courier_availability_location_gist',
    'location_pings_location_gist',
    'tariff_zones_area_gist',
    'orders_pickup_location_gist',
    'orders_dropoff_location_gist'
  )
    AND access_method.amname = 'gist';
  IF gist_count <> 6 THEN
    RAISE EXCEPTION 'Se esperaban 6 índices GiST y hay %', gist_count;
  END IF;

  SELECT index_def.indisunique INTO accepted_unique
  FROM pg_class index_rel
  JOIN pg_index index_def ON index_def.indexrelid = index_rel.oid
  WHERE index_rel.relname = 'dispatch_offers_one_accepted';
  IF accepted_unique IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'Falta el índice único de una oferta aceptada';
  END IF;

  INSERT INTO restaurants (
    id, "legalName", "tradeName", nit, email, "phoneE164", "createdAt", "updatedAt"
  )
  VALUES (
    '11111111-1111-1111-1111-111111111111',
    'Prueba geo',
    'Prueba geo',
    '900000001',
    'geo@example.invalid',
    '+570000000000',
    now(),
    now()
  );
  INSERT INTO establishments (id, "restaurantId", name, "createdAt", "updatedAt")
  VALUES (
    '22222222-2222-2222-2222-222222222222',
    '11111111-1111-1111-1111-111111111111',
    'Prueba',
    now(),
    now()
  );
  INSERT INTO branches (id, "establishmentId", name, "addressLine", location, "createdAt", "updatedAt")
  VALUES
    (
      '33333333-3333-3333-3333-333333333333',
      '22222222-2222-2222-2222-222222222222',
      'punto-a',
      'sintetica',
      ST_GeogFromText('SRID=4326;POINT(-73.9132 4.9655)'),
      now(),
      now()
    ),
    (
      '44444444-4444-4444-4444-444444444444',
      '22222222-2222-2222-2222-222222222222',
      'punto-b',
      'sintetica',
      ST_GeogFromText('SRID=4326;POINT(-73.9200 4.9700)'),
      now(),
      now()
    );

  SELECT ST_DWithin(a.location, b.location, 2000), ST_Distance(a.location, b.location)
  INTO dentro, metros
  FROM branches a
  JOIN branches b ON a.name = 'punto-a' AND b.name = 'punto-b';
  IF NOT dentro OR metros < 500 OR metros > 2000 THEN
    RAISE EXCEPTION 'ST_DWithin de 2 km no está en metros (dentro=%, metros=%)', dentro, metros;
  END IF;
  RAISE NOTICE 'ST_DWithin 2000 m = %, distancia = % m', dentro, metros;

  INSERT INTO audit_logs (id, "actorKind", action, "entityType", "entityId")
  VALUES (gen_random_uuid(), 'SYSTEM', 'probe', 'probe', gen_random_uuid());
  BEGIN
    UPDATE audit_logs SET action = 'changed';
    RAISE EXCEPTION 'UPDATE de audit_logs no fue rechazado';
  EXCEPTION
    WHEN OTHERS THEN
      IF SQLERRM NOT LIKE '%append-only%' THEN
        RAISE;
      END IF;
  END;
  RAISE NOTICE 'UPDATE de audit_logs rechazado';
END $$;
