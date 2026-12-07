import { createHash } from "node:crypto";
import { Pool } from "pg";

export const TEST_LEGAL_VERSION = "2026-test-1";

// This fixed notice and its digest are synthetic and never available in app seed scripts.
const CONTACT_NOTICE_BODY =
  "Aviso sintético exclusivo para pruebas automatizadas de contacto por pedido";
export const TEST_CONTACT_NOTICE = {
  id: "1c3f1dd2-0472-4e80-ac63-5e305e3e34e6",
  version: TEST_LEGAL_VERSION,
  contentHash: createHash("sha256").update(CONTACT_NOTICE_BODY, "utf8").digest("hex"),
};
export const TEST_CONTACT_DECLARATION = {
  customerDataDeclaration: true,
  customerContactNotice: TEST_CONTACT_NOTICE,
};

const TEST_PUBLISHED_LEGAL_DOCUMENTS: ReadonlyArray<{
  kind: "TERMS" | "PRIVACY_NOTICE" | "DOCUMENT_PROCESSING";
  content: string;
}> = [
  { kind: "TERMS", content: "Documento de prueba de términos y condiciones" },
  { kind: "PRIVACY_NOTICE", content: "Documento de prueba de política de privacidad" },
  { kind: "DOCUMENT_PROCESSING", content: "Documento de prueba de tratamiento de documentos" },
];

export async function seedPublishedTestLegalDocuments(pool: Pool): Promise<void> {
  for (const doc of TEST_PUBLISHED_LEGAL_DOCUMENTS) {
    const hash = createHash("sha256").update(doc.content, "utf8").digest("hex");
    await pool.query(
      `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
       VALUES (gen_random_uuid(), $1::"LegalDocumentKind", $2, $3, $4, 'PUBLISHED'::"LegalDocumentStatus", now(), now())
       ON CONFLICT (kind, version) DO NOTHING`,
      [doc.kind, TEST_LEGAL_VERSION, hash, doc.content],
    );
  }
}

export async function resetDatabase(
  databaseUrl: string,
  options?: { seedLegalDocuments?: boolean; seedContactNotice?: boolean },
): Promise<void> {
  const pool = new Pool({ connectionString: databaseUrl });
  try {
    await pool.query(`DELETE FROM notification_outbox`);
    await pool.query(`DELETE FROM tracking_accesses`);
    await pool.query(`DELETE FROM tracking_links`);
    await pool.query(`DELETE FROM pin_attempts`);
    await pool.query(`DELETE FROM dispatch_offers`);
    await pool.query(`DELETE FROM order_events`);
    await pool.query(`DELETE FROM tariff_quotes`);
    await pool.query(`DELETE FROM incident_events`);
    await pool.query(`DELETE FROM incidents`);
    await pool.query(`DELETE FROM orders`);
    await pool.query(`DELETE FROM location_pings`);
    await pool.query(`DELETE FROM courier_availabilities`);
    await pool.query(`DELETE FROM verification_decisions`);
    await pool.query(`DELETE FROM verification_cases`);
    await pool.query(`DELETE FROM courier_documents`);
    await pool.query(`DELETE FROM vehicles`);
    await pool.query(`DELETE FROM couriers`);
    await pool.query(`DELETE FROM courier_invitations`);
    await pool.query(`DELETE FROM data_subject_requests`);
    await pool.query(`ALTER TABLE consent_records DISABLE TRIGGER consent_records_no_mutate`);
    try {
      await pool.query(`DELETE FROM consent_records`);
    } finally {
      await pool.query(`ALTER TABLE consent_records ENABLE TRIGGER consent_records_no_mutate`);
    }
    await pool.query(`ALTER TABLE legal_documents DISABLE TRIGGER legal_documents_no_mutate`);
    try {
      await pool.query(`DELETE FROM legal_documents`);
    } finally {
      await pool.query(`ALTER TABLE legal_documents ENABLE TRIGGER legal_documents_no_mutate`);
    }
    await pool.query(`ALTER TABLE audit_logs DISABLE TRIGGER audit_logs_no_update`);
    await pool.query(`DELETE FROM audit_logs`);
    await pool.query(`ALTER TABLE audit_logs ENABLE TRIGGER audit_logs_no_update`);
    await pool.query(`DELETE FROM subscription_payment_declarations`);
    await pool.query(`DELETE FROM subscription_events`);
    await pool.query(`DELETE FROM restaurant_subscriptions`);
    await pool.query(`DELETE FROM subscription_plans`);
    await pool.query(`DELETE FROM restaurant_memberships`);
    await pool.query(`DELETE FROM admin_profiles`);
    await pool.query(`DELETE FROM device_push_tokens`);
    await pool.query(`DELETE FROM sessions`);
    await pool.query(`DELETE FROM rate_limit_buckets`);
    await pool.query(`DELETE FROM stored_objects`);
    await pool.query(`DELETE FROM restaurants`);
    await pool.query(`DELETE FROM users`);
    if (options?.seedLegalDocuments !== false) {
      await seedPublishedTestLegalDocuments(pool);
    }
    if (options?.seedContactNotice === true) {
      await pool.query(
        `INSERT INTO legal_documents (id, kind, version, "contentHash", content, status, "publishedAt", "effectiveFrom")
        VALUES ($1, 'ORDER_CONTACT_NOTICE'::"LegalDocumentKind", $2, $3, $4, 'PUBLISHED'::"LegalDocumentStatus", now(), now())`,
        [
          TEST_CONTACT_NOTICE.id,
          TEST_CONTACT_NOTICE.version,
          TEST_CONTACT_NOTICE.contentHash,
          CONTACT_NOTICE_BODY,
        ],
      );
    }
  } finally {
    await pool.end();
  }
}
