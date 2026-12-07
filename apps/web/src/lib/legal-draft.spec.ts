import {
  extractLegalDocumentMetadata,
  LEGAL_DOC_MAP,
  readLegalDraft,
  type LegalDocSlug,
} from "./legal";

describe("Fase 2 — borradores legales cuando no hay versión publicada", () => {
  it.each([
    "terminos",
    "privacidad",
    "domiciliarios",
    "restaurantes",
    "autorizacion",
    "geolocalizacion",
  ] as const)(
    "%s tiene borrador en docs/legal marcado como borrador con vigencia pendiente",
    (slug: LegalDocSlug) => {
      const draft = readLegalDraft(slug);
      expect(draft).not.toBeNull();
      expect(draft).toContain("BORRADOR");
      const meta = extractLegalDocumentMetadata(draft ?? "");
      expect(meta.effectiveDateIsPending).toBe(true);
    },
  );

  it("aviso, verificación y contacto no tienen borrador en el repositorio (vacío documentado)", () => {
    for (const slug of ["aviso", "verificacion", "contacto"] as const) {
      expect("file" in LEGAL_DOC_MAP[slug]).toBe(false);
      expect(readLegalDraft(slug)).toBeNull();
    }
  });
});
