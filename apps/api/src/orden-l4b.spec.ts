import { TEST_CONTACT_DECLARATION, TEST_CONTACT_NOTICE } from "../test/reset-db.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { HttpException, NotFoundException } from "@nestjs/common";
import type { AuditRecorder } from "./audit/audit.service.js";
import type { Database } from "./database.js";
import { AuthError, parseRegistrationInput } from "./identity/identity.service.js";
import { IdentityRepository, InvalidLegalDocumentError } from "./identity/identity.repository.js";
import type { AuthenticatedRequest } from "./identity/session.guard.js";
import {
  CUSTOMER_DATA_DECLARATION_REQUIRED_CODE,
  CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION,
  hasCustomerDataDeclaration,
  recordCustomerDataDeclaration,
} from "./orders/customer-data-declaration.js";
import type { JourneyRepository } from "./orders/journey.repository.js";
import type { OrderRepository } from "./orders/order.repository.js";
import { OrdersController } from "./orders/orders.controller.js";
import type { PublishRepository } from "./orders/publish.repository.js";
import {
  PURPOSE_TO_LEGAL_DOCUMENT_KIND,
  PRIVACY_PURPOSE_MATRIX,
  renderPrivacyPurposeMatrixMarkdown,
} from "./privacy/legal-documents.js";
import {
  PUBLIC_PHONE_CONSENT_REQUIRED_CODE,
  PUBLIC_PHONE_PUBLICATION_STATEMENT_VERSION,
} from "./restaurants/public-phone.js";
import { RestaurantRepository } from "./restaurants/restaurant.repository.js";
import { RestaurantsController } from "./restaurants/restaurants.controller.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const migrationPath = path.join(
  here,
  "..",
  "prisma",
  "migrations",
  "20261202130000_orden_l4b_041_042_044_consent_evidence",
  "migration.sql",
);

const validPublishBody = {
  mode: "DIRECT",
  courierId: "cour-1",
  customerName: "Cliente Ficticio",
  customerPhone: "+573001110162",
  dropoffAddress: "Carrera 7 # 10-15",
  longitude: -73.9132,
  latitude: 4.9655,
};

async function catchHttp(fn: () => Promise<unknown>): Promise<HttpException> {
  try {
    await fn();
  } catch (error) {
    expect(error).toBeInstanceOf(HttpException);
    return error as HttpException;
  }
  throw new Error("Se esperaba HttpException");
}

describe("L4-B ORDEN 044: casillas separadas y transmisión internacional", () => {
  const base = { email: "persona@example.invalid", password: "clave-segura-123", client: "WEB" };

  it("rechaza el registro sin la casilla propia de transmisión internacional (422), aunque acepte términos y autorización", () => {
    for (const value of [undefined, false, "true", 1]) {
      let caught: unknown;
      try {
        parseRegistrationInput({
          ...base,
          consents: {
            termsAccepted: true,
            privacyAccepted: true,
            ...(value === undefined ? {} : { internationalTransmissionAccepted: value }),
          },
        });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(AuthError);
      expect((caught as AuthError).status).toBe(422);
      expect((caught as AuthError).message).toContain("transmisión internacional");
    }
  });

  it("acepta el registro con las casillas obligatorias y deja el mercadeo apagado por defecto", () => {
    const parsed = parseRegistrationInput({
      ...base,
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
    });
    expect(parsed.consents.internationalTransmissionAccepted).toBe(true);
    expect(parsed.consents.marketingAccepted).toBe(false);
  });

  it("el repositorio también exige la casilla (defensa en profundidad) antes de cualquier escritura", async () => {
    const sql: string[] = [];
    const client = {
      query: (text: string) => {
        sql.push(text);
        return Promise.resolve({ rows: [], rowCount: 0 });
      },
      release: () => {},
    };
    const repo = new IdentityRepository({
      pool: { connect: () => Promise.resolve(client) },
    } as unknown as Database);
    await expect(
      repo.insertUserWithConsents({
        email: "persona@example.invalid",
        phoneE164: null,
        passwordHash: "hash",
        consents: {
          version: "2026-12",
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: false,
          sensitiveDataAccepted: false,
          marketingAccepted: false,
          channel: "WEB",
        },
      }),
    ).rejects.toBeInstanceOf(InvalidLegalDocumentError);
    expect(sql.some((q) => q.includes("INSERT"))).toBe(false);
    expect(sql).toContain("ROLLBACK");
  });

  it("INTERNATIONAL_TRANSMISSION tiene su fila en la matriz P1 apuntando a PRIVACY_NOTICE y es obligatoria", () => {
    expect(PURPOSE_TO_LEGAL_DOCUMENT_KIND.INTERNATIONAL_TRANSMISSION).toBe("PRIVACY_NOTICE");
    const row = PRIVACY_PURPOSE_MATRIX.find((r) => r.purpose === "INTERNATIONAL_TRANSMISSION");
    expect(row?.requirement).toBe("OBLIGATORIA");
    expect(row?.personalData).toContain("destinos y acceso por verificar");
    expect(row?.controllerAndRecipients).not.toContain("Estados Unidos");
    const marketing = PRIVACY_PURPOSE_MATRIX.find((r) => r.purpose === "MARKETING");
    expect(marketing?.requirement).toBe("OPCIONAL");
    expect(renderPrivacyPurposeMatrixMarkdown()).toContain("ORDEN 044");
  });
});

describe("L4-B ORDEN 041: declaración del restaurante por pedido", () => {
  function controllerWith(publisher: Partial<PublishRepository>): OrdersController {
    return new OrdersController(
      {} as OrderRepository,
      publisher as PublishRepository,
      {} as JourneyRepository,
    );
  }

  it("separa los términos afirmativos de la declaración por pedido", async () => {
    const received: unknown[] = [];
    const controller = controllerWith({
      publishDirect: (input) => {
        received.push(input.acceptedRestaurantTermsId);
        return Promise.resolve("missing");
      },
    });
    const req = { auth: { userId: "owner-1" }, headers: {} } as unknown as AuthenticatedRequest;
    for (const restaurantTermsAccepted of ["true", false, true]) {
      await expect(
        controller.publish(
          "ord-1",
          {
            ...validPublishBody,
            ...TEST_CONTACT_DECLARATION,
            restaurantTermsAccepted,
            restaurantTermsDocumentId: "shown-version-id",
          },
          req,
        ),
      ).rejects.toBeInstanceOf(NotFoundException);
    }
    expect(received).toEqual([undefined, undefined, "shown-version-id"]);
  });

  it("hasCustomerDataDeclaration solo acepta true literal", () => {
    expect(hasCustomerDataDeclaration({ customerDataDeclaration: true })).toBe(true);
    for (const value of [undefined, false, "true", 1, null, {}]) {
      expect(hasCustomerDataDeclaration({ customerDataDeclaration: value })).toBe(false);
    }
    expect(hasCustomerDataDeclaration(null)).toBe(false);
  });

  it("publicar sin la declaración responde 422 con código y no llama al repositorio (cero escrituras)", async () => {
    let called = 0;
    const controller = controllerWith({
      publishDirect: () => {
        called += 1;
        return Promise.resolve("missing");
      },
      publishOpen: () => {
        called += 1;
        return Promise.resolve("missing");
      },
    });
    const req = { auth: { userId: "owner-1" }, headers: {} } as unknown as AuthenticatedRequest;
    for (const body of [
      validPublishBody,
      { ...validPublishBody, customerDataDeclaration: false },
      { ...validPublishBody, customerDataDeclaration: "true" },
      { ...validPublishBody, mode: "OPEN" },
    ]) {
      const error = await catchHttp(() => controller.publish("ord-1", body, req));
      expect(error.getStatus()).toBe(422);
      expect(error.getResponse()).toMatchObject({ code: CUSTOMER_DATA_DECLARATION_REQUIRED_CODE });
    }
    expect(called).toBe(0);
  });

  it("rechaza una declaración del restaurante sin versión exacta ni hash del aviso", async () => {
    const controller = controllerWith({
      publishDirect: () => {
        throw new Error("No se debe escribir ni publicar");
      },
    });
    const req = { auth: { userId: "owner-1" }, headers: {} } as unknown as AuthenticatedRequest;
    for (const customerContactNotice of [
      undefined,
      {},
      { ...TEST_CONTACT_NOTICE, contentHash: "invalido" },
    ]) {
      const error = await catchHttp(() =>
        controller.publish(
          "ord-1",
          { ...validPublishBody, customerDataDeclaration: true, customerContactNotice },
          req,
        ),
      );
      expect(error.getStatus()).toBe(422);
      expect(error.getResponse()).toMatchObject({ code: "LEGAL_DOCUMENT_NOT_CURRENT" });
    }
  });

  it("con la declaración pasa la evidencia (IP del proxy confiable no, User-Agent sí) al repositorio", async () => {
    const received: unknown[] = [];
    const controller = controllerWith({
      publishDirect: (input) => {
        received.push(input.customerDataDeclaration);
        return Promise.resolve("missing");
      },
    });
    const req = {
      auth: { userId: "owner-1" },
      headers: { "user-agent": "Navegador de prueba" },
      ip: "203.0.113.7",
    } as unknown as AuthenticatedRequest;
    await expect(
      controller.publish("ord-1", { ...validPublishBody, ...TEST_CONTACT_DECLARATION }, req),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(received).toEqual([
      { ip: "203.0.113.7", userAgent: "Navegador de prueba", presentedNotice: TEST_CONTACT_NOTICE },
    ]);
  });

  it("enlaza solo el ORDER_CONTACT_NOTICE vigente y rechaza la ausencia sin grabar evidencia", async () => {
    for (const noticeRows of [
      [],
      [{ ...TEST_CONTACT_NOTICE, version: "caducada" }],
      [{ ...TEST_CONTACT_NOTICE, id: "otra-version" }],
      [{ ...TEST_CONTACT_NOTICE, contentHash: "0".repeat(64) }],
      [TEST_CONTACT_NOTICE],
    ]) {
      const calls: { sql: string; params?: unknown[] }[] = [];
      const record = recordCustomerDataDeclaration(
        {
          query: (sql, params) => {
            calls.push({ sql, ...(params === undefined ? {} : { params }) });
            return Promise.resolve({ rows: noticeRows });
          },
        },
        {
          orderId: "ord-1",
          branchId: "branch-1",
          userId: "owner-1",
          meta: { userAgent: "UA", presentedNotice: TEST_CONTACT_NOTICE },
        },
      );
      if (noticeRows[0] !== TEST_CONTACT_NOTICE) {
        await expect(record).rejects.toMatchObject({
          status: 422,
          response: { code: "LEGAL_DOCUMENT_NOT_CURRENT" },
        });
        expect(calls).toHaveLength(1);
      } else {
        await record;
        expect(calls[1]?.sql).toContain("INSERT INTO order_customer_data_declarations");
        expect(calls[1]?.params).toEqual([
          "ord-1",
          "branch-1",
          "owner-1",
          TEST_CONTACT_NOTICE.id,
          CUSTOMER_DATA_DECLARATION_STATEMENT_VERSION,
          null,
          "UA",
        ]);
      }
      expect(calls[0]?.sql).toContain("status = 'PUBLISHED'");
      expect(calls[0]?.params).toEqual(["ORDER_CONTACT_NOTICE"]);
    }
  });
});

describe("L4-B ORDEN 042: autorización expresa para publicar el WhatsApp de la sucursal", () => {
  function controllerWith(repo: Partial<RestaurantRepository>, audits: unknown[]) {
    return new RestaurantsController(
      repo as RestaurantRepository,
      {
        record: (entry: unknown) => {
          audits.push(entry);
          return Promise.resolve();
        },
      } as unknown as AuditRecorder,
    );
  }
  const req = { auth: { userId: "owner-1", sessionId: "s-1" } } as AuthenticatedRequest;

  it("guardar un número sin la casilla responde 422 sin tocar repositorio ni auditoría", async () => {
    let called = 0;
    const audits: unknown[] = [];
    const controller = controllerWith(
      {
        updateBranchPublicPhone: () => {
          called += 1;
          return Promise.resolve(null);
        },
      },
      audits,
    );
    for (const body of [
      { publicPhone: "+573001234567" },
      { publicPhone: "+573001234567", publicationConsent: false },
      { publicPhone: "+573001234567", publicationConsent: "true" },
    ]) {
      const error = await catchHttp(() => controller.updatePublicPhone("r-1", "b-1", body, req));
      expect(error.getStatus()).toBe(422);
      expect(error.getResponse()).toMatchObject({ code: PUBLIC_PHONE_CONSENT_REQUIRED_CODE });
    }
    expect(called).toBe(0);
    expect(audits).toHaveLength(0);
  });

  it("quitar el número no exige casilla y deja de publicarse (autorización revocada)", async () => {
    const audits: Array<{ diff: unknown }> = [];
    const controller = controllerWith(
      {
        updateBranchPublicPhone: () =>
          Promise.resolve({
            branchId: "b-1",
            hadPublicPhone: true,
            publicPhone: null,
            publicationAuthorized: false,
          }),
      },
      audits,
    );
    const res = await controller.updatePublicPhone("r-1", "b-1", { publicPhone: null }, req);
    expect(res).toEqual({ publicPhone: null, publicationAuthorized: false });
    expect(audits[0]?.diff).toEqual({
      publicPhone: { from: "configured", to: null },
      publicationAuthorization: "revoked",
    });
  });

  it("el repositorio revoca, registra la autorización con versión y quién, y el directorio exige autorización activa del mismo número", async () => {
    const queries: Array<{ sql: string; params: unknown[] }> = [];
    const repo = new RestaurantRepository({
      pool: {
        query: (sql: string, params: unknown[]) => {
          queries.push({ sql, params });
          if (sql.includes("COUNT(*)")) {
            return Promise.resolve({ rows: [{ total: 0 }] });
          }
          if (sql.includes("WITH target")) {
            return Promise.resolve({
              rows: [
                {
                  branchId: "b-1",
                  hadPublicPhone: false,
                  publicPhone: "+573001234567",
                  authorizationId: "auth-1",
                },
              ],
            });
          }
          return Promise.resolve({ rows: [] });
        },
      },
    } as unknown as Database);
    const saved = await repo.updateBranchPublicPhone({
      restaurantId: "r-1",
      branchId: "b-1",
      actorId: "owner-1",
      publicPhone: "+573001234567",
      evidence: { ip: "203.0.113.7" },
    });
    expect(saved).toEqual({
      branchId: "b-1",
      hadPublicPhone: false,
      publicPhone: "+573001234567",
      publicationAuthorized: true,
    });
    const update = queries[0];
    expect(update?.sql).toContain(`m.role = 'OWNER'`);
    expect(update?.sql).toContain(`SET "revokedAt" = now(), "revokedById" = $3`);
    expect(update?.sql).toContain("INSERT INTO branch_public_phone_authorizations");
    expect(update?.sql).toContain("WHERE $4::varchar IS NOT NULL");
    expect(update?.params).toEqual([
      "b-1",
      "r-1",
      "owner-1",
      "+573001234567",
      PUBLIC_PHONE_PUBLICATION_STATEMENT_VERSION,
      "203.0.113.7",
      null,
    ]);

    await repo.listPublicRestaurants({ q: null, limit: 20, offset: 0 });
    const directorySql = queries.slice(1).map((q) => q.sql);
    for (const sql of directorySql) {
      expect(sql).toContain("FROM branch_public_phone_authorizations a");
      expect(sql).toContain(`a."revokedAt" IS NULL`);
      expect(sql).toContain(`a."phoneE164" = b."publicPhone"`);
    }
  });
});

describe("L4-B migración", () => {
  it("es aditiva: no borra, no reescribe filas existentes, no publica documentos y protege la evidencia", () => {
    const sql = fs.readFileSync(migrationPath, "utf8");
    const code = sql
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("--"))
      .join("\n");
    expect(code).toContain(`ADD VALUE IF NOT EXISTS 'INTERNATIONAL_TRANSMISSION'`);
    expect(code).not.toMatch(/\bDROP\s+(TABLE|COLUMN|TYPE)\b/i);
    expect(code).not.toMatch(/\bDELETE\s+FROM\b/i);
    expect(code).not.toMatch(/\bTRUNCATE\b/i);
    expect(code).not.toMatch(
      /\bUPDATE\s+"?(branches|orders|users|legal_documents|consent_records)"?\b/i,
    );
    expect(code).not.toMatch(/INSERT\s+INTO/i);
    expect(code).toContain("BEFORE UPDATE ON order_customer_data_declarations");
    expect(code).toContain("BEFORE UPDATE ON branch_public_phone_authorizations");
  });
});
