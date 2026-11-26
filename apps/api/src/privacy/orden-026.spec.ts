import { HttpException } from "@nestjs/common";
import type { Database } from "../database.js";
import { parseRegistrationInput } from "../identity/identity.service.js";
import { PrivacyController } from "./privacy.controller.js";
import { PrivacyRepository } from "./privacy.repository.js";

const TERMS_ID = "11111111-1111-4111-8111-111111111111";
const PRIVACY_ID = "22222222-2222-4222-8222-222222222222";
const DOC_PROC_ID = "33333333-3333-4333-8333-333333333333";

describe("Misión 026 — Endurecimiento de seguridad D19 (API)", () => {
  it("1) parseRegistrationInput rechaza DOCUMENT_PROCESSING en consents.documents cuando sensitiveDataAccepted es false (422)", () => {
    let caught: unknown;
    try {
      parseRegistrationInput({
        email: "cliente-m26@example.invalid",
        password: "ClaveSeguraM26_2026",
        client: "WEB",
        role: "CUSTOMER",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          sensitiveDataAccepted: false,
          documents: {
            TERMS: TERMS_ID,
            PRIVACY_NOTICE: PRIVACY_ID,
            DOCUMENT_PROCESSING: DOC_PROC_ID,
          },
        },
      });
    } catch (error) {
      caught = error;
    }
    expect(caught).toMatchObject({ status: 422 });
  });

  it("2) POST /v1/legal-documents rechaza version > 20 caracteres con 422 en lugar de 500 PG 22001", async () => {
    let insertCalled = false;
    const controller = new PrivacyController({
      insertDocument: () => {
        insertCalled = true;
        return Promise.resolve("conflict");
      },
    } as unknown as PrivacyRepository);

    await expect(
      controller.publish(
        {
          kind: "TERMS",
          version: "2026-version-muy-larga-12345",
          content: "Texto legal de prueba",
        },
        { adminRole: "SUPERADMIN" } as never,
      ),
    ).rejects.toMatchObject({ status: 422 });
    expect(insertCalled).toBe(false);
  });

  it("3) PrivacyRepository.revoke revoca en un CTE atómico cualquier GEOLOCATION activo restante y pasa el turno a OFFLINE", async () => {
    const queries: Array<{ sql: string; params: unknown[] | undefined }> = [];
    const repo = new PrivacyRepository({
      pool: {
        query: (sql: string, params?: unknown[]) => {
          queries.push({ sql, params });
          return Promise.resolve({ rows: [{ id: "consent-geo-2" }], rowCount: 1 });
        },
      },
    } as unknown as Database);

    const revoked = await repo.revoke("consent-geo-2", "user-courier-1");
    expect(revoked).toBe(true);
    expect(queries).toHaveLength(1);
    expect(queries[0]?.params).toEqual(["consent-geo-2", "user-courier-1"]);
    expect(queries[0]?.sql).toContain("purpose = 'GEOLOCATION'");
    expect(queries[0]?.sql).toContain("id <> $1");
    expect(queries[0]?.sql).toContain("UPDATE courier_availabilities");
    expect(queries[0]?.sql).toContain("SET state = 'OFFLINE'");
  });

  it("4) POST /v1/data-subject-requests/:id/process devuelve 409 si la solicitud ya fue procesada", async () => {
    const controller = new PrivacyController({
      processDataSubjectRequest: () => Promise.resolve("already_processed" as const),
    } as unknown as PrivacyRepository);

    await expect(
      controller.processDsr("dsr-closed-1", { action: "COMPLETE" }, {
        auth: { userId: "admin-1" },
      } as never),
    ).rejects.toBeInstanceOf(HttpException);

    await expect(
      controller.processDsr("dsr-closed-1", { action: "COMPLETE" }, {
        auth: { userId: "admin-1" },
      } as never),
    ).rejects.toMatchObject({ status: 409 });
  });
});
