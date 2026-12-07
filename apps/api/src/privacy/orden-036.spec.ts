import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HttpException, NotFoundException } from "@nestjs/common";
import type { Database } from "../database.js";
import type { AdminRequest } from "../identity/admin.guard.js";
import {
  IdentityRepository,
  LegalDocumentNotCurrentError,
} from "../identity/identity.repository.js";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import {
  CONSENT_PURPOSES,
  LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
  LEGAL_DOCUMENT_KINDS,
  LEGAL_DOCUMENT_NOT_CURRENT_CODE,
  LEGAL_DOCUMENT_NOT_DRAFT_CODE,
  LEGAL_DOCUMENT_STATUSES,
  PRIVACY_PURPOSE_MATRIX,
  PURPOSE_TO_LEGAL_DOCUMENT_KIND,
  hasLegalDocumentDraftMarkers,
  renderPrivacyPurposeMatrixMarkdown,
} from "./legal-documents.js";
import { PrivacyController } from "./privacy.controller.js";
import { PrivacyRepository } from "./privacy.repository.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiRoot = path.resolve(__dirname, "../..");
const schemaPath = path.join(apiRoot, "prisma/schema.prisma");
const migrationPath = path.join(
  apiRoot,
  "prisma/migrations/20261201120000_orden_036_d19_legal_document_lifecycle_and_kinds/migration.sql",
);

function parsePrismaEnumValues(schema: string, enumName: string): string[] {
  const match = new RegExp(`enum\\s+${enumName}\\s*\\{([^}]*)\\}`, "m").exec(schema);
  if (match === null || match[1] === undefined) {
    throw new Error(`No se encontró enum ${enumName} en schema.prisma`);
  }
  return match[1]
    .split(/\r?\n/)
    .map((line) => line.replace(/\/\/.*$/, "").trim())
    .filter((line) => line.length > 0);
}

async function catchHttp(fn: () => Promise<unknown>): Promise<HttpException> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return error as HttpException;
  }
  throw new Error("Se esperaba HttpException");
}

describe("ORDEN 036 - D19 P1 + P2 + P5 (modelo, matriz de finalidades, borrador/publicación y validaciones)", () => {
  const validUuid = "11111111-1111-4111-8111-111111111111";

  it("1) Matriz P1 tiene exactamente 1 fila por cada valor de enum ConsentPurpose en schema.prisma y coincide con PURPOSE_TO_LEGAL_DOCUMENT_KIND", () => {
    const schema = fs.readFileSync(schemaPath, "utf8");
    const prismaPurposes = parsePrismaEnumValues(schema, "ConsentPurpose");
    const prismaKinds = parsePrismaEnumValues(schema, "LegalDocumentKind");
    const prismaStatuses = parsePrismaEnumValues(schema, "LegalDocumentStatus");

    expect([...CONSENT_PURPOSES].sort()).toEqual([...prismaPurposes].sort());
    expect([...LEGAL_DOCUMENT_KINDS].sort()).toEqual([...prismaKinds].sort());
    expect([...LEGAL_DOCUMENT_STATUSES]).toEqual(prismaStatuses);

    expect(prismaKinds).toEqual(
      expect.arrayContaining([
        "PRIVACY_NOTICE",
        "TERMS",
        "GEOLOCATION_CONSENT",
        "DOCUMENT_PROCESSING",
        "TERMS_RESTAURANT",
        "TERMS_COURIER",
        "MARKETING_CONSENT",
        "ORDER_CONTACT_NOTICE",
      ]),
    );

    const matrixPurposes = PRIVACY_PURPOSE_MATRIX.map((row) => row.purpose);
    expect(matrixPurposes).toHaveLength(prismaPurposes.length);
    expect(new Set(matrixPurposes).size).toBe(prismaPurposes.length);
    expect([...matrixPurposes].sort()).toEqual([...prismaPurposes].sort());

    for (const row of PRIVACY_PURPOSE_MATRIX) {
      expect(row.legalDocumentKind).toBe(PURPOSE_TO_LEGAL_DOCUMENT_KIND[row.purpose]);
      expect(row.personalData.trim().length).toBeGreaterThan(10);
      expect(["OBLIGATORIA", "OPCIONAL"]).toContain(row.requirement);
      expect(row.legalBasis).toContain("PENDIENTE revisión jurídica");
      expect(row.controllerAndRecipients.trim().length).toBeGreaterThan(10);
      expect(row.evidenceRetained.trim().length).toBeGreaterThan(10);
    }

    const markdown = renderPrivacyPurposeMatrixMarkdown();
    expect(markdown).toContain("Pendiente de revisión jurídica final");
    for (const row of PRIVACY_PURPOSE_MATRIX) {
      expect(markdown).toContain(`\`${row.purpose}\``);
      expect(markdown).toContain(`\`${row.legalDocumentKind}\``);
    }
  });

  it("2) hasLegalDocumentDraftMarkers detecta [PENDIENTE, BORRADOR, DRAFT y TODO sin distinguir mayúsculas y permite texto limpio", () => {
    expect(hasLegalDocumentDraftMarkers("Texto con [PENDIENTE de abogado]")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("Sección [ pendiente ]")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("Este es un BORRADOR interno")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("Versión borrador inicial")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("Legal DRAFT copy")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("OFICIAL INTERNO · No vigente públicamente")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("TODO: completar cláusula")).toBe(true);
    expect(hasLegalDocumentDraftMarkers("todo por revisar")).toBe(true);

    expect(hasLegalDocumentDraftMarkers("Documento de prueba versión 1.0")).toBe(false);
    expect(hasLegalDocumentDraftMarkers("Política de prueba para verificación automatizada")).toBe(
      false,
    );
  });

  it("3) PrivacyController permite crear DRAFT con marcadores pero bloquea publicación con 422 LEGAL_DOCUMENT_HAS_DRAFT_MARKERS", async () => {
    const adminReq = {
      auth: { userId: "admin-1", sessionId: "sess-1" },
      adminRole: "SUPERADMIN",
      headers: {},
    } as unknown as AdminRequest;

    const draftRepo = {
      insertDocument: () =>
        Promise.resolve({
          id: validUuid,
          kind: "ORDER_CONTACT_NOTICE",
          version: "2026-12-d1",
          contentHash: "a".repeat(64),
          status: "DRAFT",
          effectiveFrom: null,
        }),
      publishDraftDocument: () => Promise.resolve("has_draft_markers"),
    } as unknown as PrivacyRepository;
    const ctrl = new PrivacyController(draftRepo);

    const created = await ctrl.createDraft(
      {
        kind: "ORDER_CONTACT_NOTICE",
        version: "2026-12-d1",
        content: "Documento de prueba [PENDIENTE revisión jurídica]",
      },
      adminReq,
    );
    expect(created).toEqual({
      id: validUuid,
      kind: "ORDER_CONTACT_NOTICE",
      version: "2026-12-d1",
      contentHash: "a".repeat(64),
      status: "DRAFT",
      effectiveFrom: null,
    });

    const publishDraftErr = await catchHttp(() => ctrl.publishDraft(validUuid, {}, adminReq));
    expect(publishDraftErr.getStatus()).toBe(422);
    expect(publishDraftErr.getResponse()).toMatchObject({
      code: LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
    });

    const directPublishRepo = new PrivacyRepository({
      pool: { query: () => Promise.resolve({ rows: [], rowCount: 0 }) },
    } as unknown as Database);
    const directCtrl = new PrivacyController(directPublishRepo);

    // POST /v1/legal-documents sin status crea DRAFT por defecto (nunca publica implícitamente)
    const defaultDraftRepo = {
      insertDocument: (input: { status?: string }) =>
        Promise.resolve({
          id: validUuid,
          kind: "MARKETING_CONSENT",
          version: "2026-12-def",
          contentHash: "b".repeat(64),
          status: input.status ?? "DRAFT",
          effectiveFrom: null,
        }),
    } as unknown as PrivacyRepository;
    const defaultDraftCtrl = new PrivacyController(defaultDraftRepo);
    const createdDefault = await defaultDraftCtrl.publish(
      {
        kind: "MARKETING_CONSENT",
        version: "2026-12-def",
        content: "Texto BORRADOR guardado en DRAFT por defecto",
      },
      adminReq,
    );
    expect(createdDefault.status).toBe("DRAFT");
    expect(createdDefault.effectiveFrom).toBeNull();

    // Publicación explícita con status: "PUBLISHED" y marcador de borrador -> 422 LEGAL_DOCUMENT_HAS_DRAFT_MARKERS
    const directErr = await catchHttp(() =>
      directCtrl.publish(
        {
          kind: "MARKETING_CONSENT",
          version: "2026-12-p1",
          content: "Texto BORRADOR de prueba",
          status: "PUBLISHED",
        },
        adminReq,
      ),
    );
    expect(directErr.getStatus()).toBe(422);
    expect(directErr.getResponse()).toMatchObject({
      code: LEGAL_DOCUMENT_HAS_DRAFT_MARKERS_CODE,
    });
  });

  it("4) PrivacyController.publishDraft devuelve 409 LEGAL_DOCUMENT_NOT_DRAFT si ya no es DRAFT, 404 si no existe y 422 si effectiveFrom es inválido", async () => {
    const adminReq = {
      auth: { userId: "admin-1", sessionId: "sess-1" },
      adminRole: "SUPERADMIN",
      headers: {},
    } as unknown as AdminRequest;

    const repoNotDraft = {
      publishDraftDocument: () => Promise.resolve("not_draft"),
    } as unknown as PrivacyRepository;
    const ctrlNotDraft = new PrivacyController(repoNotDraft);
    const notDraftErr = await catchHttp(() => ctrlNotDraft.publishDraft(validUuid, {}, adminReq));
    expect(notDraftErr.getStatus()).toBe(409);
    expect(notDraftErr.getResponse()).toMatchObject({ code: LEGAL_DOCUMENT_NOT_DRAFT_CODE });

    const invalidDateErr = await catchHttp(() =>
      ctrlNotDraft.publishDraft(validUuid, { effectiveFrom: "fecha-invalida" }, adminReq),
    );
    expect(invalidDateErr.getStatus()).toBe(422);

    const repoMissing = {
      publishDraftDocument: () => Promise.resolve("missing"),
    } as unknown as PrivacyRepository;
    const ctrlMissing = new PrivacyController(repoMissing);
    await expect(ctrlMissing.publishDraft(validUuid, {}, adminReq)).rejects.toThrow(
      NotFoundException,
    );
  });

  it("5) PrivacyController.grant devuelve 422 LEGAL_DOCUMENT_NOT_CURRENT cuando insertConsent retorna not_current", async () => {
    const userReq = {
      auth: { userId: "user-1", sessionId: "sess-1" },
      headers: {},
    } as unknown as AuthenticatedRequest;

    const repo = {
      insertConsent: () => Promise.resolve({ kind: "not_current" }),
    } as unknown as PrivacyRepository;
    const ctrl = new PrivacyController(repo);

    const err = await catchHttp(() =>
      ctrl.grant({ legalDocumentId: validUuid, purpose: "ORDER_CONTACT", channel: "WEB" }, userReq),
    );
    expect(err.getStatus()).toBe(422);
    expect(err.getResponse()).toMatchObject({ code: LEGAL_DOCUMENT_NOT_CURRENT_CODE });
  });

  it("6) Aceptar TERMS en registro nunca crea MARKETING implícito y marketingAccepted sin MARKETING_CONSENT vigente falla con ROLLBACK y 0 escrituras", async () => {
    const docs = [
      { id: "doc-terms", kind: "TERMS", version: "2026-12", publishedAt: 10 },
      { id: "doc-priv", kind: "PRIVACY_NOTICE", version: "2026-12", publishedAt: 10 },
    ];
    const users: string[] = [];
    const consents: Array<{ purpose: string; legalDocumentId: string }> = [];
    const sqlLog: string[] = [];

    const client = {
      query: (sql: string, params?: unknown[]) => {
        sqlLog.push(sql.trim());
        if (sql === "BEGIN" || sql === "COMMIT" || sql === "ROLLBACK") {
          return Promise.resolve({ rows: [], rowCount: 0 });
        }
        if (
          sql.includes("FROM legal_documents") &&
          sql.includes('ORDER BY "effectiveFrom" DESC, "publishedAt" DESC')
        ) {
          const kind = String(params?.[0]);
          const found = docs.find((d) => d.kind === kind);
          return Promise.resolve({ rows: found ? [found] : [], rowCount: found ? 1 : 0 });
        }
        if (sql.includes("INSERT INTO users")) {
          users.push(String(params?.[0]));
          return Promise.resolve({
            rows: [{ id: "u-1", email: String(params?.[0]), phoneE164: null, status: "ACTIVE" }],
            rowCount: 1,
          });
        }
        if (sql.includes("INSERT INTO consent_records")) {
          consents.push({
            legalDocumentId: String(params?.[1]),
            purpose: String(params?.[2]),
          });
          return Promise.resolve({ rows: [], rowCount: 1 });
        }
        throw new Error(`SQL no esperado en prueba ORDEN 036: ${sql}`);
      },
      release: () => {},
    };
    const repo = new IdentityRepository({
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database);

    // Aceptar TERMS + PRIVACY_NOTICE sin marketingAccepted -> nunca crea MARKETING ni ORDER_CONTACT
    const ok = await repo.insertUserWithConsents({
      email: "sin-marketing@example.invalid",
      phoneE164: null,
      passwordHash: "hash",
      consents: {
        version: "2026-12",
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
        sensitiveDataAccepted: false,
        marketingAccepted: false,
        channel: "WEB",
      },
    });
    // ORDEN 044 (L4-B): se agrega el registro separado de la transmisión internacional; sigue sin
    // crear MARKETING ni ORDER_CONTACT.
    expect(ok.consentPurposes).toEqual([
      "TERMS_ACCEPTANCE",
      "ACCOUNT",
      "INTERNATIONAL_TRANSMISSION",
    ]);
    expect(consents.map((c) => c.purpose)).toEqual([
      "TERMS_ACCEPTANCE",
      "ACCOUNT",
      "INTERNATIONAL_TRANSMISSION",
    ]);

    // marketingAccepted: true sin MARKETING_CONSENT publicado -> LegalDocumentNotCurrentError + ROLLBACK + 0 escrituras nuevas
    const usersBefore = users.length;
    const consentsBefore = consents.length;
    await expect(
      repo.insertUserWithConsents({
        email: "con-marketing@example.invalid",
        phoneE164: null,
        passwordHash: "hash",
        consents: {
          version: "2026-12",
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
          sensitiveDataAccepted: false,
          marketingAccepted: true,
          channel: "WEB",
        },
      }),
    ).rejects.toThrow(LegalDocumentNotCurrentError);
    expect(users).toHaveLength(usersBefore);
    expect(consents).toHaveLength(consentsBefore);
    expect(sqlLog).toContain("ROLLBACK");
    expect(sqlLog.some((q) => q.includes("INSERT INTO legal_documents"))).toBe(false);
  });

  it("7) La migración ORDEN 036+036b es aditiva, deja heredados en DRAFT sin effectiveFrom, permite DRAFT->RETIRED, no siembra textos legales y mantiene prohibido DELETE", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    expect(sql).toContain("ADD VALUE IF NOT EXISTS 'TERMS_RESTAURANT'");
    expect(sql).toContain("ADD VALUE IF NOT EXISTS 'TERMS_COURIER'");
    expect(sql).toContain("ADD VALUE IF NOT EXISTS 'MARKETING_CONSENT'");
    expect(sql).toContain("ADD VALUE IF NOT EXISTS 'ORDER_CONTACT_NOTICE'");
    expect(sql).toContain(
      "CREATE TYPE \"LegalDocumentStatus\" AS ENUM ('DRAFT', 'PUBLISHED', 'RETIRED')",
    );
    expect(sql).toContain(`NOT NULL DEFAULT 'DRAFT'`);
    expect(sql).not.toContain(`DEFAULT 'PUBLISHED'`);
    expect(sql).not.toMatch(/UPDATE\s+"?legal_documents"?\s+SET\s+"effectiveFrom"/i);
    expect(sql).toContain(`OLD."status" = 'DRAFT'::"LegalDocumentStatus"`);
    expect(sql).toContain(`AND NEW."status" = 'RETIRED'::"LegalDocumentStatus"`);
    expect(sql).toContain("IF TG_OP = 'DELETE' THEN");
    expect(sql).not.toMatch(/INSERT\s+INTO\s+"?legal_documents"?/i);
  });
});
