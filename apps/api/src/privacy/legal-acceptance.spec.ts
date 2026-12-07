import { createHash } from "node:crypto";
import type { AuthenticatedRequest } from "../identity/session.guard.js";
import { findPublicLegalDocument } from "./legal-acceptance.js";
import { PrivacyController } from "./privacy.controller.js";
import type { PrivacyRepository } from "./privacy.repository.js";

const req = { auth: { userId: "actual-user" }, headers: {} } as AuthenticatedRequest;
function controllerWith(repo: Partial<PrivacyRepository>) {
  return new PrivacyController(repo as PrivacyRepository);
}
describe("documento exacto y aceptación legal", () => {
  it.each(["LEG-009", "LEG-010", "MARKETING_CONSENT", "internal"])(
    "rechaza el tipo %s antes de consultar",
    async (kind) => {
      const api = controllerWith({
        getPublicDocument: () => {
          throw new Error("no debe consultar");
        },
      });
      await expect(api.getPublicDocument(kind)).rejects.toMatchObject({ status: 404 });
    },
  );
  it("limita vigencia y valida hash de la copia publicada", async () => {
    const content = "texto verificado";
    const contentHash = createHash("sha256").update(content).digest("hex");
    const query = jestlessQuery((sql, params) => {
      expect(sql).toContain("status = 'PUBLISHED'");
      expect(sql).toContain('"effectiveFrom" <= now()');
      expect(params).toEqual(["TERMS_COURIER"]);
      return [{ id: "doc", content, contentHash }];
    });
    await expect(findPublicLegalDocument({ query }, "TERMS_COURIER")).resolves.toMatchObject({
      content,
      contentHash,
    });
    const altered = jestlessQuery(() => [{ id: "doc", content: "cambiado", contentHash }]);
    await expect(findPublicLegalDocument({ query: altered }, "TERMS_COURIER")).resolves.toBeNull();
  });
  it("vincula al actor autenticado y exige afirmación literal", async () => {
    const api = controllerWith({
      acceptLegalDocument: (input) => {
        expect(input.userId).toBe("actual-user");
        return Promise.resolve({
          allowed: true,
          currentId: "doc",
          id: "evidence",
          legalDocumentId: input.legalDocumentId,
        });
      },
    });
    const body = {
      role: "COURIER",
      purpose: "TERMS_ACCEPTANCE",
      legalDocumentId: "10000000-0000-4000-8000-000000000001",
      channel: "MOBILE",
      userId: "wrong",
    };
    await expect(api.acceptLegalDocument({ ...body, accepted: "true" }, req)).rejects.toMatchObject(
      { status: 422 },
    );
    await expect(api.acceptLegalDocument({ ...body, accepted: true }, req)).resolves.toEqual({
      id: "evidence",
      legalDocumentId: "10000000-0000-4000-8000-000000000001",
    });
  });
  it.each([
    [false, 403],
    [true, 422],
  ])("rechaza roles ajenos y versiones no vigentes", async (allowed, expectedStatus) => {
    const api = controllerWith({
      acceptLegalDocument: () =>
        Promise.resolve({
          allowed,
          currentId: "current",
          id: null,
          legalDocumentId: null,
        }),
    });
    await expect(
      api.acceptLegalDocument(
        {
          role: "COURIER",
          purpose: "TERMS_ACCEPTANCE",
          legalDocumentId: "10000000-0000-4000-8000-000000000002",
          channel: "MOBILE",
          accepted: true,
        },
        req,
      ),
    ).rejects.toMatchObject({ status: expectedStatus });
  });
});
function jestlessQuery(impl: (sql: string, parameters: unknown[]) => Record<string, unknown>[]) {
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- pg-style typed test double.
  return <T extends Record<string, unknown>>(sql: string, parameters: unknown[]) =>
    Promise.resolve({
      rows: impl(sql, parameters) as T[],
    });
}
