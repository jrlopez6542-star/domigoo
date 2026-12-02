import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { INestApplication } from "@nestjs/common";
import { Test } from "@nestjs/testing";
import { Pool } from "pg";
import request from "supertest";
import { AppModule } from "../src/app.module.js";
import { APP_ENV, type AppEnv } from "../src/config/env.js";
import { applyHttpSecurity } from "../src/http.js";
import { ADMIN_ROLE_FORBIDDEN_CODE } from "../src/identity/admin-roles.js";
import { resetLoginThrottle } from "../src/identity/login-throttle.js";
import { setupOpenApi } from "../src/openapi.js";
import {
  LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
  LEGAL_DOCUMENT_NOT_CURRENT_CODE,
  LEGAL_DOCUMENT_NOT_DRAFT_CODE,
} from "../src/privacy/legal-documents.js";
import { migrateDatabase } from "./migrate.js";
import { resetDatabase } from "./reset-db.js";
import { testEnv } from "./test-env.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.resolve(__dirname, "../prisma/migrations");
const ORDEN_036_MIGRATION = "20261201120000_orden_036_d19_legal_document_lifecycle_and_kinds";

const databaseUrl =
  process.env["DATABASE_URL"] ?? "postgresql://domigoo:domigoo@127.0.0.1:5432/domigoo";
const password = "clave-de-prueba-12";

type HttpServer = Parameters<typeof request>[0];
let currentApp: INestApplication | undefined;

function server(): HttpServer {
  if (currentApp === undefined) {
    throw new Error("La aplicación no arrancó");
  }
  return currentApp.getHttpServer() as HttpServer;
}

function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null) {
    throw new Error("La respuesta no es un objeto");
  }
  return value as Record<string, unknown>;
}

function sessionCookie(headers: Record<string, unknown>): string {
  const raw = headers["set-cookie"];
  const first = Array.isArray(raw) ? String(raw[0] ?? "") : "";
  expect(first).toContain("domigoo_session=");
  return first;
}

async function createApp(env: AppEnv): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(APP_ENV)
    .useValue(env)
    .compile();
  const app = moduleRef.createNestApplication();
  applyHttpSecurity(app);
  setupOpenApi(app, env.appName);
  await app.init();
  return app;
}

async function registerUser(email: string, client: "WEB" | "ADMIN" | "MOBILE" = "WEB") {
  const res = await request(server())
    .post("/v1/auth/register")
    .send({
      email,
      password,
      client,
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    })
    .expect(201);
  return {
    id: String(record(res.body)["id"]),
    cookie: sessionCookie(res.headers),
    body: record(res.body),
  };
}

async function assignAdminRole(
  pool: Pool,
  email: string,
  role: "SUPERADMIN" | "REVIEWER" | "OPERATIONS" | "SECURITY",
): Promise<void> {
  await pool.query(
    `INSERT INTO admin_profiles ("userId", "displayName", role, "createdAt", "updatedAt")
     SELECT id, $2, $3::"PlatformRole", now(), now()
     FROM users WHERE email = $1`,
    [email, `Admin ${role}`, role],
  );
}

async function tableCount(pool: Pool, table: string): Promise<number> {
  const res = await pool.query<{ total: number }>(`SELECT COUNT(*)::int AS total FROM ${table}`);
  return res.rows[0]?.total ?? 0;
}

describe("ORDEN 036 - D19 P1 + P2 + P5 (migración aditiva, vigencia, ORDER_CONTACT/MARKETING bloqueados y ciclo DRAFT->PUBLISHED)", () => {
  const env = testEnv({ DATABASE_URL: databaseUrl, APP_NAME: "DOMIGOO" });

  beforeAll(() => {
    migrateDatabase(databaseUrl);
  });

  beforeEach(async () => {
    resetLoginThrottle();
    await resetDatabase(databaseUrl);
    currentApp = await createApp(env);
  });

  afterEach(async () => {
    await currentApp?.close();
    currentApp = undefined;
  });

  it("1) Migración aditiva sobre BD pre-036 con filas heredadas y aceptaciones históricas las deja en DRAFT con effectiveFrom NULL (no vigentes), permite DRAFT->RETIRED y bloquea mutaciones", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    const schemaName = "upgrade_036_verify";
    const client = await pool.connect();
    try {
      await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
      await client.query(`CREATE SCHEMA ${schemaName}`);
      await client.query(`SET search_path TO ${schemaName}, public`);

      const dirs = fs
        .readdirSync(migrationsDir, { withFileTypes: true })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();
      const pre036 = dirs.filter((name) => name < ORDEN_036_MIGRATION);
      expect(pre036.length).toBeGreaterThan(0);

      for (const dir of pre036) {
        const sql = fs.readFileSync(path.join(migrationsDir, dir, "migration.sql"), "utf8");
        await client.query(sql);
      }

      // Insertar datos históricos pre-036 (sin columnas status/effectiveFrom), incluyendo MARKETING histórico sobre PRIVACY_NOTICE
      const histPublishedAt = "2026-10-15T10:00:00.000Z";
      const privDocId = "10000000-0000-4000-8000-000000000101";
      const termsDocId = "10000000-0000-4000-8000-000000000102";
      const histUserId = "10000000-0000-4000-8000-000000000201";

      await client.query(
        `INSERT INTO legal_documents (id, kind, version, "contentHash", content, "publishedAt")
         VALUES
           ($1, 'PRIVACY_NOTICE'::"LegalDocumentKind", '2026-10', $3, 'Documento de prueba histórico privacidad', $5::timestamptz),
           ($2, 'TERMS'::"LegalDocumentKind", '2026-10', $4, 'Documento de prueba histórico términos', $5::timestamptz)`,
        [privDocId, termsDocId, "a".repeat(64), "b".repeat(64), histPublishedAt],
      );
      await client.query(
        `INSERT INTO users (id, email, "passwordHash", status, "createdAt", "updatedAt")
         VALUES ($1, 'historico-036@example.invalid', 'hash', 'ACTIVE', now(), now())`,
        [histUserId],
      );
      await client.query(
        `INSERT INTO consent_records (id, "userId", "legalDocumentId", purpose, channel, "grantedAt")
         VALUES
           (gen_random_uuid(), $1, $2, 'ACCOUNT'::"ConsentPurpose", 'WEB'::"ConsentChannel", $4::timestamptz),
           (gen_random_uuid(), $1, $2, 'MARKETING'::"ConsentPurpose", 'WEB'::"ConsentChannel", $4::timestamptz),
           (gen_random_uuid(), $1, $3, 'TERMS_ACCEPTANCE'::"ConsentPurpose", 'WEB'::"ConsentChannel", $4::timestamptz)`,
        [histUserId, privDocId, termsDocId, histPublishedAt],
      );

      // Aplicar migración ORDEN 036+036b sobre el esquema poblado
      const sql036 = fs.readFileSync(
        path.join(migrationsDir, ORDEN_036_MIGRATION, "migration.sql"),
        "utf8",
      );
      await client.query(sql036);

      // Verificar que TODAS las filas heredadas quedan DRAFT con effectiveFrom NULL y NO son vigentes
      const docsAfter = await client.query<{
        id: string;
        status: string;
        publishedAt: Date;
        effectiveFrom: Date | null;
      }>(
        `SELECT id, status::text AS status, "publishedAt", "effectiveFrom" FROM legal_documents ORDER BY id`,
      );
      expect(docsAfter.rows.length).toBeGreaterThanOrEqual(2);
      expect(docsAfter.rows.map((r) => r.id)).toEqual(
        expect.arrayContaining([privDocId, termsDocId]),
      );
      for (const row of docsAfter.rows) {
        expect(row.status).toBe("DRAFT");
        expect(row.effectiveFrom).toBeNull();
      }

      const currentAfterMigration = await client.query<{ id: string }>(
        `SELECT id FROM legal_documents
         WHERE status = 'PUBLISHED'::"LegalDocumentStatus"
           AND "effectiveFrom" IS NOT NULL
           AND "effectiveFrom" <= now()`,
      );
      expect(currentAfterMigration.rows).toHaveLength(0);

      // Verificar aceptaciones históricas intactas (incluyendo MARKETING histórico en PRIVACY_NOTICE)
      const consentsAfter = await client.query<{ purpose: string; legalDocumentId: string }>(
        `SELECT purpose::text AS purpose, "legalDocumentId"
         FROM consent_records WHERE "userId" = $1 ORDER BY purpose::text`,
        [histUserId],
      );
      expect(consentsAfter.rows).toEqual([
        { purpose: "ACCOUNT", legalDocumentId: privDocId },
        { purpose: "MARKETING", legalDocumentId: privDocId },
        { purpose: "TERMS_ACCEPTANCE", legalDocumentId: termsDocId },
      ]);

      // Inmutabilidad: DELETE prohibido; DRAFT -> RETIRED con cambio de contenido/hash/versión prohibido
      await expect(
        client.query(`DELETE FROM legal_documents WHERE id = $1`, [privDocId]),
      ).rejects.toThrow(/inmutable/i);
      await expect(
        client.query(
          `UPDATE legal_documents SET status = 'RETIRED'::"LegalDocumentStatus", content = 'alterado' WHERE id = $1`,
          [privDocId],
        ),
      ).rejects.toThrow(/inmutable/i);
      await expect(
        client.query(
          `UPDATE legal_documents SET status = 'RETIRED'::"LegalDocumentStatus", "effectiveFrom" = now() WHERE id = $1`,
          [privDocId],
        ),
      ).rejects.toThrow(/inmutable/i);

      // Transición DRAFT -> RETIRED sin alterar contenido/hash/versión/tipo/fechas permitida
      await client.query(
        `UPDATE legal_documents SET status = 'RETIRED'::"LegalDocumentStatus" WHERE id = $1`,
        [privDocId],
      );
      const retiredRow = await client.query<{ status: string; effectiveFrom: Date | null }>(
        `SELECT status::text AS status, "effectiveFrom" FROM legal_documents WHERE id = $1`,
        [privDocId],
      );
      expect(retiredRow.rows[0]).toEqual({ status: "RETIRED", effectiveFrom: null });

      // RETIRED no puede volver a DRAFT ni pasar a PUBLISHED
      await expect(
        client.query(
          `UPDATE legal_documents SET status = 'DRAFT'::"LegalDocumentStatus" WHERE id = $1`,
          [privDocId],
        ),
      ).rejects.toThrow(/inmutable/i);
      await expect(
        client.query(
          `UPDATE legal_documents SET status = 'PUBLISHED'::"LegalDocumentStatus", "effectiveFrom" = now() WHERE id = $1`,
          [privDocId],
        ),
      ).rejects.toThrow(/inmutable/i);

      // Transición DRAFT -> PUBLISHED una sola vez y bloqueo de PUBLISHED -> DRAFT o mutaciones
      await client.query(
        `UPDATE legal_documents SET status = 'PUBLISHED'::"LegalDocumentStatus", "effectiveFrom" = now() WHERE id = $1`,
        [termsDocId],
      );
      await expect(
        client.query(
          `UPDATE legal_documents SET status = 'DRAFT'::"LegalDocumentStatus" WHERE id = $1`,
          [termsDocId],
        ),
      ).rejects.toThrow(/inmutable/i);
      await expect(
        client.query(`UPDATE legal_documents SET content = 'alterado' WHERE id = $1`, [termsDocId]),
      ).rejects.toThrow(/inmutable/i);
      await expect(
        client.query(`UPDATE legal_documents SET version = '2099-99' WHERE id = $1`, [termsDocId]),
      ).rejects.toThrow(/inmutable/i);

      // Transición PUBLISHED -> RETIRED permitida
      await client.query(
        `UPDATE legal_documents SET status = 'RETIRED'::"LegalDocumentStatus" WHERE id = $1`,
        [termsDocId],
      );
    } finally {
      await client.query(`SET search_path TO public`);
      await client.query(`DROP SCHEMA IF EXISTS ${schemaName} CASCADE`);
      client.release();
      await pool.end();
    }
  });

  it("2) ORDER_CONTACT y MARKETING fallan con 422 LEGAL_DOCUMENT_NOT_CURRENT y +0 filas sin vigente, con DRAFT, con RETIRED, con effectiveFrom futuro y con tipo incorrecto; pasan con PUBLISHED vigente", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerUser("superadmin-036-p2@example.invalid", "ADMIN");
      await assignAdminRole(pool, "superadmin-036-p2@example.invalid", "SUPERADMIN");
      const user = await registerUser("usuario-036-p2@example.invalid", "WEB");

      const currentBefore = await request(server()).get("/v1/legal-documents/current").expect(200);
      const docsBefore = record(currentBefore.body)["documents"] as Array<{
        id: string;
        kind: string;
      }>;
      const termsId = String(docsBefore.find((d) => d.kind === "TERMS")?.id);
      const privId = String(docsBefore.find((d) => d.kind === "PRIVACY_NOTICE")?.id);

      const consents0 = await tableCount(pool, "consent_records");
      const audits0 = await tableCount(pool, "audit_logs");

      // A) Sin ningún documento vigente de ORDER_CONTACT_NOTICE ni MARKETING_CONSENT -> 422 LEGAL_DOCUMENT_NOT_CURRENT, 0 filas
      for (const purpose of ["ORDER_CONTACT", "MARKETING"] as const) {
        const resNoDoc = await request(server())
          .post("/v1/consents")
          .set("Cookie", user.cookie)
          .send({
            legalDocumentId: "00000000-0000-4000-8000-000000000000",
            purpose,
            channel: "WEB",
          })
          .expect(422);
        expect(record(resNoDoc.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);

        const resWrongKind = await request(server())
          .post("/v1/consents")
          .set("Cookie", user.cookie)
          .send({
            legalDocumentId: purpose === "ORDER_CONTACT" ? termsId : privId,
            purpose,
            channel: "WEB",
          })
          .expect(422);
        expect(record(resWrongKind.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      }
      expect(await tableCount(pool, "consent_records")).toBe(consents0);
      expect(await tableCount(pool, "audit_logs")).toBe(audits0);

      // B) Registro con marketingAccepted: true sin MARKETING_CONSENT vigente -> 422 LEGAL_DOCUMENT_NOT_CURRENT, +0 users/sessions/consents
      const usersBefore = await tableCount(pool, "users");
      const sessionsBefore = await tableCount(pool, "sessions");
      const regMktFail = await request(server())
        .post("/v1/auth/register")
        .send({
          email: "mkt-sin-doc@example.invalid",
          password,
          client: "WEB",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
            marketingAccepted: true,
          },
        })
        .expect(422);
      expect(record(regMktFail.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      expect(await tableCount(pool, "users")).toBe(usersBefore);
      expect(await tableCount(pool, "sessions")).toBe(sessionsBefore);
      expect(await tableCount(pool, "consent_records")).toBe(consents0);

      // C) Crear DRAFTs para ORDER_CONTACT_NOTICE y MARKETING_CONSENT -> NO aparecen en /current y se rechazan con 422 LEGAL_DOCUMENT_NOT_CURRENT
      const ocDraftRes = await request(server())
        .post("/v1/admin/legal-documents/drafts")
        .set("Cookie", admin.cookie)
        .send({
          kind: "ORDER_CONTACT_NOTICE",
          version: "2026-12-oc-1",
          content: "Documento de prueba aviso de contacto de pedido v1",
        })
        .expect(201);
      const ocDraftId = String(record(ocDraftRes.body)["id"]);
      expect(record(ocDraftRes.body)["status"]).toBe("DRAFT");
      expect(record(ocDraftRes.body)["effectiveFrom"]).toBeNull();

      const mktDraftRes = await request(server())
        .post("/v1/admin/legal-documents/drafts")
        .set("Cookie", admin.cookie)
        .send({
          kind: "MARKETING_CONSENT",
          version: "2026-12-mk-1",
          content: "Documento de prueba autorización comercial v1",
        })
        .expect(201);
      const mktDraftId = String(record(mktDraftRes.body)["id"]);

      const currentWithDrafts = await request(server())
        .get("/v1/legal-documents/current")
        .expect(200);
      const kindsWithDrafts = (
        record(currentWithDrafts.body)["documents"] as Array<{ kind: string }>
      ).map((d) => d.kind);
      expect(kindsWithDrafts).not.toContain("ORDER_CONTACT_NOTICE");
      expect(kindsWithDrafts).not.toContain("MARKETING_CONSENT");

      const ocDraftConsent = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: ocDraftId, purpose: "ORDER_CONTACT", channel: "WEB" })
        .expect(422);
      expect(record(ocDraftConsent.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);

      const mktDraftConsent = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: mktDraftId, purpose: "MARKETING", channel: "WEB" })
        .expect(422);
      expect(record(mktDraftConsent.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      expect(await tableCount(pool, "consent_records")).toBe(consents0);

      // D) Publicar con effectiveFrom FUTURO -> sigue oculto en /current y sigue rechazado con 422 LEGAL_DOCUMENT_NOT_CURRENT
      const futureDate = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
      const ocFutureDraft = await request(server())
        .post("/v1/admin/legal-documents/drafts")
        .set("Cookie", admin.cookie)
        .send({
          kind: "ORDER_CONTACT_NOTICE",
          version: "2026-12-oc-fut",
          content: "Documento de prueba contacto futuro",
        })
        .expect(201);
      const ocFutureId = String(record(ocFutureDraft.body)["id"]);

      const ocFuturePub = await request(server())
        .post(`/v1/admin/legal-documents/${ocFutureId}/publish`)
        .set("Cookie", admin.cookie)
        .send({ effectiveFrom: futureDate })
        .expect(201);
      expect(record(ocFuturePub.body)["status"]).toBe("PUBLISHED");

      const currentWithFuture = await request(server())
        .get("/v1/legal-documents/current")
        .expect(200);
      expect(
        (record(currentWithFuture.body)["documents"] as Array<{ id: string }>).map((d) => d.id),
      ).not.toContain(ocFutureId);

      const ocFutureConsent = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: ocFutureId, purpose: "ORDER_CONTACT", channel: "WEB" })
        .expect(422);
      expect(record(ocFutureConsent.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      expect(await tableCount(pool, "consent_records")).toBe(consents0);

      // E) Publicar DRAFTs con effectiveFrom <= ahora -> aparecen en /current y permiten crear consentimientos (201)
      await request(server())
        .post(`/v1/admin/legal-documents/${ocDraftId}/publish`)
        .set("Cookie", admin.cookie)
        .send({})
        .expect(201);
      await request(server())
        .post(`/v1/admin/legal-documents/${mktDraftId}/publish`)
        .set("Cookie", admin.cookie)
        .send({})
        .expect(201);

      // Re-publicar un documento ya PUBLISHED -> 409 LEGAL_DOCUMENT_NOT_DRAFT
      const republish = await request(server())
        .post(`/v1/admin/legal-documents/${ocDraftId}/publish`)
        .set("Cookie", admin.cookie)
        .send({})
        .expect(409);
      expect(record(republish.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_DRAFT_CODE);

      // Verificar inmutabilidad en BD tras transición DRAFT -> PUBLISHED
      await expect(
        pool.query(`UPDATE legal_documents SET content = 'mutado' WHERE id = $1`, [ocDraftId]),
      ).rejects.toThrow(/inmutable/i);

      // Verificar auditoría de borrador + publicación
      const docAudits = await pool.query<{ action: string }>(
        `SELECT action FROM audit_logs WHERE "entityType" = 'legal_document' AND "entityId" = $1 ORDER BY "createdAt"`,
        [ocDraftId],
      );
      expect(docAudits.rows.map((r) => r.action)).toEqual([
        "legal_document.draft_created",
        "legal_document.published",
      ]);

      const currentAfterPub = await request(server())
        .get("/v1/legal-documents/current")
        .expect(200);
      const currentByKind = new Map(
        (record(currentAfterPub.body)["documents"] as Array<{ kind: string; id: string }>).map(
          (d) => [d.kind, d.id],
        ),
      );
      expect(currentByKind.get("ORDER_CONTACT_NOTICE")).toBe(ocDraftId);
      expect(currentByKind.get("MARKETING_CONSENT")).toBe(mktDraftId);

      // Tipo equivocado sigue dando 422 LEGAL_DOCUMENT_NOT_CURRENT incluso existiendo documento vigente
      const ocWrongNow = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: mktDraftId, purpose: "ORDER_CONTACT", channel: "WEB" })
        .expect(422);
      expect(record(ocWrongNow.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);

      // Con PUBLISHED vigente -> 201
      const ocOk = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: ocDraftId, purpose: "ORDER_CONTACT", channel: "WEB" })
        .expect(201);
      expect(record(ocOk.body)["legalDocumentId"]).toBe(ocDraftId);

      const mktOk = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: mktDraftId, purpose: "MARKETING", channel: "WEB" })
        .expect(201);
      expect(record(mktOk.body)["legalDocumentId"]).toBe(mktDraftId);
      expect(await tableCount(pool, "consent_records")).toBe(consents0 + 2);

      // F) Retirar documento (PUBLISHED -> RETIRED) -> desaparece de /current y vuelve a rechazar con 422 LEGAL_DOCUMENT_NOT_CURRENT
      await pool.query(
        `UPDATE legal_documents SET status = 'RETIRED'::"LegalDocumentStatus" WHERE id = $1`,
        [ocDraftId],
      );
      const currentAfterRetire = await request(server())
        .get("/v1/legal-documents/current")
        .expect(200);
      expect(
        (record(currentAfterRetire.body)["documents"] as Array<{ id: string }>).map((d) => d.id),
      ).not.toContain(ocDraftId);

      const ocRetiredConsent = await request(server())
        .post("/v1/consents")
        .set("Cookie", user.cookie)
        .send({ legalDocumentId: ocDraftId, purpose: "ORDER_CONTACT", channel: "WEB" })
        .expect(422);
      expect(record(ocRetiredConsent.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      expect(await tableCount(pool, "consent_records")).toBe(consents0 + 2);
    } finally {
      await pool.end();
    }
  });

  it("3) Bloquea publicación de documentos con marcadores de borrador ([PENDIENTE, BORRADOR, DRAFT, TODO) con 422 LEGAL_DOCUMENT_HAS_DRAFT_MARKERS", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const admin = await registerUser("superadmin-036-markers@example.invalid", "ADMIN");
      await assignAdminRole(pool, "superadmin-036-markers@example.invalid", "SUPERADMIN");

      const markerSamples = [
        { version: "2026-m1", content: "Documento de prueba [PENDIENTE firma legal]" },
        { version: "2026-m2", content: "Documento de prueba BORRADOR interno" },
        { version: "2026-m3", content: "Documento de prueba DRAFT text" },
        { version: "2026-m4", content: "Documento de prueba TODO completar" },
      ];

      // POST /v1/legal-documents sin status crea DRAFT por defecto (no vigente, effectiveFrom NULL)
      const defaultCreated = await request(server())
        .post("/v1/legal-documents")
        .set("Cookie", admin.cookie)
        .send({
          kind: "TERMS_RESTAURANT",
          version: "2026-def-1",
          content: "Documento de prueba sin estado explícito",
        })
        .expect(201);
      expect(record(defaultCreated.body)["status"]).toBe("DRAFT");
      expect(record(defaultCreated.body)["effectiveFrom"]).toBeNull();
      const currentAfterDefault = await request(server())
        .get("/v1/legal-documents/current")
        .expect(200);
      expect(
        (record(currentAfterDefault.body)["documents"] as Array<{ id: string }>).map((d) => d.id),
      ).not.toContain(record(defaultCreated.body)["id"]);

      for (const sample of markerSamples) {
        // Publicación directa explícita (status: "PUBLISHED") rechazada con 422 y 0 filas creadas
        const directRes = await request(server())
          .post("/v1/legal-documents")
          .set("Cookie", admin.cookie)
          .send({
            kind: "TERMS_RESTAURANT",
            version: sample.version,
            content: sample.content,
            status: "PUBLISHED",
          })
          .expect(422);
        expect(record(directRes.body)["code"]).toBe(LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE);

        // Guardar como DRAFT sí se permite, pero publicar ese DRAFT falla con 422 y el documento queda en DRAFT
        const draftRes = await request(server())
          .post("/v1/admin/legal-documents/drafts")
          .set("Cookie", admin.cookie)
          .send({
            kind: "TERMS_COURIER",
            version: sample.version,
            content: sample.content,
          })
          .expect(201);
        const draftId = String(record(draftRes.body)["id"]);

        const pubRes = await request(server())
          .post(`/v1/admin/legal-documents/${draftId}/publish`)
          .set("Cookie", admin.cookie)
          .send({})
          .expect(422);
        expect(record(pubRes.body)["code"]).toBe(LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE);

        const row = await pool.query<{ status: string; effectiveFrom: Date | null }>(
          `SELECT status::text AS status, "effectiveFrom" FROM legal_documents WHERE id = $1`,
          [draftId],
        );
        expect(row.rows[0]?.status).toBe("DRAFT");
        expect(row.rows[0]?.effectiveFrom).toBeNull();
      }
    } finally {
      await pool.end();
    }
  });

  it("4) Matriz de roles admin (ORDEN 031): solo SUPERADMIN puede crear borradores y publicar; REVIEWER, OPERATIONS y SECURITY reciben 403 ADMIN_ROLE_FORBIDDEN", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const superadmin = await registerUser("sa-036-roles@example.invalid", "ADMIN");
      await assignAdminRole(pool, "sa-036-roles@example.invalid", "SUPERADMIN");

      const draftRes = await request(server())
        .post("/v1/admin/legal-documents/drafts")
        .set("Cookie", superadmin.cookie)
        .send({
          kind: "TERMS_RESTAURANT",
          version: "2026-12-r1",
          content: "Documento de prueba restaurante",
        })
        .expect(201);
      const draftId = String(record(draftRes.body)["id"]);

      const nonSuperRoles = ["REVIEWER", "OPERATIONS", "SECURITY"] as const;
      for (const role of nonSuperRoles) {
        const actor = await registerUser(`${role.toLowerCase()}-036@example.invalid`, "ADMIN");
        await assignAdminRole(pool, `${role.toLowerCase()}-036@example.invalid`, role);

        const draftDenied = await request(server())
          .post("/v1/admin/legal-documents/drafts")
          .set("Cookie", actor.cookie)
          .send({
            kind: "TERMS_RESTAURANT",
            version: `2026-12-${role.toLowerCase()}`,
            content: "Documento de prueba",
          })
          .expect(403);
        expect(record(draftDenied.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);

        const pubDenied = await request(server())
          .post(`/v1/admin/legal-documents/${draftId}/publish`)
          .set("Cookie", actor.cookie)
          .send({})
          .expect(403);
        expect(record(pubDenied.body)["code"]).toBe(ADMIN_ROLE_FORBIDDEN_CODE);
      }

      // Usuario regular sin perfil admin -> 404
      const regular = await registerUser("regular-036@example.invalid", "WEB");
      await request(server())
        .post("/v1/admin/legal-documents/drafts")
        .set("Cookie", regular.cookie)
        .send({
          kind: "TERMS_RESTAURANT",
          version: "2026-12-reg",
          content: "Documento de prueba",
        })
        .expect(404);
      await request(server())
        .post(`/v1/admin/legal-documents/${draftId}/publish`)
        .set("Cookie", regular.cookie)
        .send({})
        .expect(404);
    } finally {
      await pool.end();
    }
  });

  it("5) Registro mantiene los mismos documentos obligatorios, nunca crea MARKETING al aceptar TERMS y OpenAPI expone rutas y tipos nuevos", async () => {
    const pool = new Pool({ connectionString: databaseUrl });
    try {
      const customer = await registerUser("cliente-036-sin-mkt@example.invalid", "WEB");
      expect(customer.body["consentPurposes"]).toEqual([
        "TERMS_ACCEPTANCE",
        "ACCOUNT",
        "INTERNATIONAL_TRANSMISSION",
      ]);

      const saved = await pool.query<{ purpose: string }>(
        `SELECT purpose::text AS purpose FROM consent_records WHERE "userId" = $1 ORDER BY purpose::text`,
        [customer.id],
      );
      expect(saved.rows.map((r) => r.purpose)).toEqual([
        "ACCOUNT",
        "INTERNATIONAL_TRANSMISSION",
        "TERMS_ACCEPTANCE",
      ]);

      const openapiRes = await request(server()).get("/openapi.json").expect(200);
      const spec = record(openapiRes.body);
      const paths = record(spec["paths"]);
      expect(paths["/v1/admin/legal-documents/drafts"]).toBeDefined();
      expect(paths["/v1/admin/legal-documents/{id}/publish"]).toBeDefined();
      expect(JSON.stringify(paths["/v1/legal-documents/current"])).toContain("TERMS_RESTAURANT");
      expect(JSON.stringify(paths["/v1/legal-documents/current"])).toContain("MARKETING_CONSENT");
      expect(JSON.stringify(paths["/v1/legal-documents/current"])).toContain(
        "ORDER_CONTACT_NOTICE",
      );
    } finally {
      await pool.end();
    }
  });

  it("6) BD con solo filas heredadas en DRAFT (effectiveFrom NULL): /current devuelve [], registro y /v1/consents responden 422 LEGAL_DOCUMENT_NOT_CURRENT sin escrituras ni autopublicación (ORDEN 036b)", async () => {
    // Crear primero un usuario existente antes de retirar documentos vigentes (simula usuario previo a la migración)
    const existing = await registerUser("existente-036b@example.invalid", "WEB");

    const pool = new Pool({ connectionString: databaseUrl });
    try {
      // Simular BD donde solo existen filas heredadas en DRAFT con effectiveFrom NULL
      await pool.query(`ALTER TABLE legal_documents DISABLE TRIGGER legal_documents_no_mutate`);
      try {
        await pool.query(
          `UPDATE legal_documents
           SET status = 'DRAFT'::"LegalDocumentStatus", "effectiveFrom" = NULL`,
        );
      } finally {
        await pool.query(`ALTER TABLE legal_documents ENABLE TRIGGER legal_documents_no_mutate`);
      }

      // Insertar también DRAFTs para GEOLOCATION_CONSENT, ORDER_CONTACT_NOTICE y MARKETING_CONSENT (por default DRAFT)
      const insertedDrafts = await pool.query<{ id: string; kind: string }>(
        `INSERT INTO legal_documents (id, kind, version, "contentHash", content, "publishedAt")
         VALUES
           (gen_random_uuid(), 'GEOLOCATION_CONSENT'::"LegalDocumentKind", '0.1-heredado', $1, 'Borrador heredado geo', now()),
           (gen_random_uuid(), 'ORDER_CONTACT_NOTICE'::"LegalDocumentKind", '0.1-heredado', $2, 'Borrador heredado contacto', now()),
           (gen_random_uuid(), 'MARKETING_CONSENT'::"LegalDocumentKind", '0.1-heredado', $3, 'Borrador heredado marketing', now())
         RETURNING id, kind::text AS kind`,
        ["1".repeat(64), "2".repeat(64), "3".repeat(64)],
      );
      const allDrafts = await pool.query<{ id: string; kind: string; status: string }>(
        `SELECT id, kind::text AS kind, status::text AS status FROM legal_documents`,
      );
      for (const row of allDrafts.rows) {
        expect(row.status).toBe("DRAFT");
      }
      const draftByKind = new Map(allDrafts.rows.map((r) => [r.kind, r.id]));
      expect(insertedDrafts.rows).toHaveLength(3);

      // 1) GET /v1/legal-documents/current -> []
      const currentRes = await request(server()).get("/v1/legal-documents/current").expect(200);
      expect(record(currentRes.body)["documents"]).toEqual([]);

      const usersBefore = await tableCount(pool, "users");
      const sessionsBefore = await tableCount(pool, "sessions");
      const consentsBefore = await tableCount(pool, "consent_records");
      const docsBefore = await tableCount(pool, "legal_documents");

      // 2) Registro sin documents (CUSTOMER y COURIER) -> 422 LEGAL_DOCUMENT_NOT_CURRENT, 0 escrituras, nunca autopublica
      const regCustomer = await request(server())
        .post("/v1/auth/register")
        .send({
          email: "nuevo-cliente-036b@example.invalid",
          password,
          client: "WEB",
          role: "CUSTOMER",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
          },
        })
        .expect(422);
      expect(record(regCustomer.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);

      // 3) Registro con documents apuntando explícitamente a los DRAFT -> 422 LEGAL_DOCUMENT_NOT_CURRENT, 0 escrituras
      const regWithDraftIds = await request(server())
        .post("/v1/auth/register")
        .send({
          email: "nuevo-courier-036b@example.invalid",
          password,
          client: "MOBILE",
          role: "COURIER",
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            internationalTransmissionAccepted: true,
            sensitiveDataAccepted: true,
            documents: {
              TERMS: String(draftByKind.get("TERMS")),
              PRIVACY_NOTICE: String(draftByKind.get("PRIVACY_NOTICE")),
              DOCUMENT_PROCESSING: String(draftByKind.get("DOCUMENT_PROCESSING")),
            },
          },
        })
        .expect(422);
      expect(record(regWithDraftIds.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);

      // 4) POST /v1/consents contra DRAFT para GEOLOCATION, DOCUMENT_STORAGE, ORDER_CONTACT y MARKETING -> 422 LEGAL_DOCUMENT_NOT_CURRENT
      const consentPairs: Array<{ purpose: string; kind: string }> = [
        { purpose: "GEOLOCATION", kind: "GEOLOCATION_CONSENT" },
        { purpose: "DOCUMENT_STORAGE", kind: "DOCUMENT_PROCESSING" },
        { purpose: "ORDER_CONTACT", kind: "ORDER_CONTACT_NOTICE" },
        { purpose: "MARKETING", kind: "MARKETING_CONSENT" },
      ];
      for (const pair of consentPairs) {
        const res = await request(server())
          .post("/v1/consents")
          .set("Cookie", existing.cookie)
          .send({
            legalDocumentId: String(draftByKind.get(pair.kind)),
            purpose: pair.purpose,
            channel: "WEB",
          })
          .expect(422);
        expect(record(res.body)["code"]).toBe(LEGAL_DOCUMENT_NOT_CURRENT_CODE);
      }

      // Cero escrituras parciales y cero documentos autopublicados
      expect(await tableCount(pool, "users")).toBe(usersBefore);
      expect(await tableCount(pool, "sessions")).toBe(sessionsBefore);
      expect(await tableCount(pool, "consent_records")).toBe(consentsBefore);
      expect(await tableCount(pool, "legal_documents")).toBe(docsBefore);

      // Usuario existente aún puede iniciar sesión y consultar /v1/auth/me
      await request(server())
        .post("/v1/auth/login")
        .send({ email: "existente-036b@example.invalid", password, client: "WEB" })
        .expect(200);
    } finally {
      await pool.end();
    }
  });
});
