import fs from "node:fs";
import path from "node:path";
import { LEGAL_DOCUMENT_LABELS } from "./legal-consents.js";

function read(relative: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");
}

describe("ORDEN 047 (L4-A) - la interfaz no afirma cumplimiento legal ni rotula como sensibles los documentos de verificación", () => {
  it("el rótulo de DOCUMENT_PROCESSING es 'Tratamiento de documentos de verificación'", () => {
    expect(LEGAL_DOCUMENT_LABELS["DOCUMENT_PROCESSING"]).toBe(
      "Tratamiento de documentos de verificación",
    );
    for (const label of Object.values(LEGAL_DOCUMENT_LABELS)) {
      expect(label.toLowerCase()).not.toContain("sensible");
    }
  });

  it("client-portal.tsx ya no dice 'conforme a la Ley 1581' y usa el texto propuesto en PC-17", () => {
    const content = read("src/components/client-portal.tsx");
    expect(content).not.toMatch(/conforme\s+a\s+la\s+Ley\s+1581/);
    expect(content).not.toContain("Ley 1581");
    expect(content).toContain("Tus aceptaciones quedaron registradas con la versión del documento");
  });

  it("role-auth-card.tsx no usa 'datos sensibles' en textos visibles y habla de documentos de verificación", () => {
    const content = read("src/components/role-auth-card.tsx");
    expect(content).not.toMatch(/datos sensibles/i);
    expect(content).toContain("Autorizo el tratamiento de mis documentos de verificación");
    expect(content).toContain("autorizar el tratamiento de tus documentos de verificación");
  });
});
