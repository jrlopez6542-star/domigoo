import {
  buildCourierRegistrationDocuments,
  CourierApiClient,
  type MobilePublicLegalKind,
} from "./api/client.js";

const exact = {
  id: "auth-v2",
  kind: "DATA_PROCESSING_AUTH",
  version: "2.0",
  content: "# Autorización sintética\n\nTexto vigente íntegro.",
  contentHash: "a".repeat(64),
  effectiveFrom: "2026-01-01T00:00:00.000Z",
};

describe("LEGAL-IMPLEMENT-001 Expo", () => {
  it("vincula términos específicos y autorización vigente sin enviar el aviso como consentimiento", () => {
    const terms = { ...exact, kind: "TERMS_COURIER", id: "courier-v2" };
    const document = { ...exact, kind: "DOCUMENT_PROCESSING", id: "docs-v1" };
    const notice = { ...exact, kind: "PRIVACY_NOTICE", id: "notice-v1" };
    const generic = { ...exact, kind: "TERMS", id: "legacy-v1" };
    expect(buildCourierRegistrationDocuments([terms, exact, document, notice, generic])).toEqual({
      TERMS_COURIER: "courier-v2",
      DATA_PROCESSING_AUTH: "auth-v2",
      DOCUMENT_PROCESSING: "docs-v1",
    });
    expect(buildCourierRegistrationDocuments([terms, document, notice, generic])).toBeNull();
    expect(buildCourierRegistrationDocuments([exact, document, notice, generic])).toBeNull();
  });

  it("consulta cuerpo exacto por tipo y no lee anexos internos ni confunde falta de publicación", async () => {
    const calls: string[] = [];
    const client = new CourierApiClient("https://api.example.test", (url) => {
      calls.push(url);
      const found = url.endsWith("/DATA_PROCESSING_AUTH");
      return Promise.resolve({
        ok: found,
        status: found ? 200 : 404,
        json: () => Promise.resolve(found ? exact : {}),
      });
    });
    await expect(client.getPublishedLegalDocument("DATA_PROCESSING_AUTH")).resolves.toEqual(exact);
    await expect(client.getPublishedLegalDocument("PRIVACY_POLICY")).resolves.toBeNull();
    await expect(
      client.getPublishedLegalDocument("RETENTION" as MobilePublicLegalKind),
    ).rejects.toThrow("no está disponible");
    expect(calls).toEqual([
      "https://api.example.test/v1/legal-documents/current/DATA_PROCESSING_AUTH",
      "https://api.example.test/v1/legal-documents/current/PRIVACY_POLICY",
    ]);
  });

  it("exige coincidencia exacta de texto y versión para la reaceptación explícita de un rol real", async () => {
    const current = {
      id: exact.id,
      kind: exact.kind,
      version: exact.version,
      contentHash: exact.contentHash,
      effectiveFrom: exact.effectiveFrom,
    };
    const requirement = {
      role: "COURIER",
      purpose: "ACCOUNT",
      kind: exact.kind,
      accepted: false,
      current,
    };
    const calls: Array<string | undefined> = [];
    const client = new CourierApiClient("https://api.example.test", (_url, input) => {
      calls.push(input?.body);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () =>
          Promise.resolve(
            input?.method === "GET"
              ? { requirements: [requirement, { ...requirement, role: "ADMIN" }] }
              : { legalDocumentId: exact.id },
          ),
      });
    });
    const [own] = await client.getLegalAcceptance();
    expect(own).toEqual(requirement);
    await expect(
      client.acceptLegalRequirement(requirement, { ...exact, version: "1.0" }),
    ).rejects.toThrow("versión ya no coincide");
    await expect(client.acceptLegalRequirement(requirement, exact)).resolves.toBeUndefined();
    expect(calls).toEqual([
      undefined,
      JSON.stringify({
        role: "COURIER",
        purpose: "ACCOUNT",
        legalDocumentId: exact.id,
        accepted: true,
        channel: "MOBILE",
      }),
    ]);
  });
});
