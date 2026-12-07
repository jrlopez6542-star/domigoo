import { createHash } from "node:crypto";
import {
  legalReadLink,
  isPublicLegalKind,
  readPublishedLegalDocument,
  requiredPublicRegistrationKinds,
} from "./current-legal";
import { LEGAL_DOC_MAP, parseMarkdownBlocks } from "./legal";
import { buildRegisterPayload, buildRegistrationDocumentsForRole } from "./legal-consents";

const content = "# Política de datos";
const record = {
  id: "id-vigente",
  kind: "PRIVACY_POLICY",
  version: "1.0",
  contentHash: createHash("sha256").update(content).digest("hex"),
  effectiveFrom: "2026-01-01T00:00:00.000Z",
  content,
};

describe("consumo de documentos legales vigentes LEGAL-IMPLEMENT-001", () => {
  test("separa política, aviso y autorización; no permite anexos internos", () => {
    expect(LEGAL_DOC_MAP.privacidad.kind).toBe("PRIVACY_POLICY");
    expect(LEGAL_DOC_MAP.aviso.kind).toBe("PRIVACY_NOTICE");
    expect(LEGAL_DOC_MAP.autorizacion.kind).toBe("DATA_PROCESSING_AUTH");
    expect(isPublicLegalKind("LEG-009")).toBe(false);
    expect(isPublicLegalKind("LEG-010")).toBe(false);
  });

  test("rechaza categoría incorrecta, borradores, fecha futura, metadatos y texto vacío", () => {
    const doc = readPublishedLegalDocument(record, "PRIVACY_POLICY");
    expect(doc).not.toBeNull();
    if (doc === null) throw new Error("doc");
    expect(legalReadLink(doc)).toBe("/privacidad?documento=id-vigente");
    expect(readPublishedLegalDocument(record, "PRIVACY_NOTICE")).toBeNull();
    expect(readPublishedLegalDocument({ ...record, status: "DRAFT" }, "PRIVACY_POLICY")).toBeNull();
    expect(
      readPublishedLegalDocument({ ...record, effectiveFrom: "3000-01-01" }, "PRIVACY_POLICY"),
    ).toBeNull();
    expect(
      readPublishedLegalDocument({ ...record, contentHash: "abc" }, "PRIVACY_POLICY"),
    ).toBeNull();
    expect(readPublishedLegalDocument({ ...record, content: "" }, "PRIVACY_POLICY")).toBeNull();
  });

  test("rol y autorización exactos, sin marketing ni aceptación de otro rol", () => {
    expect(requiredPublicRegistrationKinds("CUSTOMER")).toEqual(["TERMS", "DATA_PROCESSING_AUTH"]);
    expect(requiredPublicRegistrationKinds("RESTAURANT")).toEqual([
      "TERMS_RESTAURANT",
      "DATA_PROCESSING_AUTH",
    ]);
    expect(requiredPublicRegistrationKinds("COURIER")).toEqual([
      "TERMS_COURIER",
      "DATA_PROCESSING_AUTH",
      "DOCUMENT_PROCESSING",
    ]);
    const docList = [
      { id: "general", kind: "TERMS", version: "1" },
      { id: "restaurant", kind: "TERMS_RESTAURANT", version: "2" },
      { id: "courier", kind: "TERMS_COURIER", version: "3" },
      { id: "account", kind: "DATA_PROCESSING_AUTH", version: "4" },
      { id: "notice", kind: "PRIVACY_NOTICE", version: "5" },
    ];
    const docs = buildRegistrationDocumentsForRole("RESTAURANT", docList);
    expect(docs).toEqual({
      ok: true,
      documents: { TERMS_RESTAURANT: "restaurant", DATA_PROCESSING_AUTH: "account" },
    });
    if (!docs.ok) throw new Error("docs");
    const payload = buildRegisterPayload({
      credentials: { email: "synthetic@example.invalid", password: "example-only", client: "WEB" },
      role: "RESTAURANT",
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
      sensitiveDataAccepted: false,
      documents: { ...docs.documents, TERMS_COURIER: "courier" },
    });
    expect(payload.consents.documents).toEqual(docs.documents);
    expect(payload.consents.marketingAccepted).toBe(false);
  });

  test("markdown de tabla imperfecta no queda en bucle", () => {
    expect(parseMarkdownBlocks("| línea suelta\n\ntexto")).toEqual([
      { type: "paragraph", text: "| línea suelta" },
      { type: "paragraph", text: "texto" },
    ]);
  });
});
