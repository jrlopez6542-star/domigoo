import fs from "node:fs";
import path from "node:path";
import {
  extractLegalDocumentMetadata,
  LEGAL_DOC_MAP,
  readLegalMarkdown,
  tokenizeLegalInline,
} from "./legal.js";

describe("ORDEN 039 — Ruta pública permanente /privacidad, metadatos en borrador y campos pendientes", () => {
  it("apunta privacidad a /privacidad y conserva las demás rutas /legal/*", () => {
    expect(LEGAL_DOC_MAP.privacidad.route).toBe("/privacidad");
    expect(LEGAL_DOC_MAP.terminos.route).toBe("/legal/terminos");
    expect(LEGAL_DOC_MAP.autorizacion.route).toBe("/legal/autorizacion");
    expect(LEGAL_DOC_MAP.restaurantes.route).toBe("/legal/restaurantes");
    expect(LEGAL_DOC_MAP.domiciliarios.route).toBe("/legal/domiciliarios");
  });

  it("extrae versión y vigencia pendiente directamente del markdown real de politica-tratamiento-datos.md", () => {
    const markdown = readLegalMarkdown("privacidad");
    const meta = extractLegalDocumentMetadata(markdown);
    expect(meta.versionLabel).toBe("Versión 0.1 (borrador)");
    expect(meta.draftDate).toBe("16 de noviembre de 2026");
    expect(meta.effectiveDateRaw).toBe("[FECHA DE ENTRADA EN VIGENCIA]");
    expect(meta.effectiveDateIsPending).toBe(true);
  });

  it("detecta campos [PENDIENTE] y marcadores equivalentes sin confundir enlaces markdown", () => {
    const tokens = tokenizeLegalInline(
      "Responsable: [RAZÓN SOCIAL], NIT [NIT], [PENDIENTE de definir], [URL PÚBLICA PENDIENTE] y ver [Consentimiento](consentimiento-geolocalizacion.md).",
    );

    const pendingValues = tokens
      .filter((t): t is Extract<typeof t, { type: "pending" }> => t.type === "pending")
      .map((t) => t.value);
    expect(pendingValues).toEqual([
      "[RAZÓN SOCIAL]",
      "[NIT]",
      "[PENDIENTE de definir]",
      "[URL PÚBLICA PENDIENTE]",
    ]);

    const linkTokens = tokens.filter(
      (t): t is Extract<typeof t, { type: "link" }> => t.type === "link",
    );
    expect(linkTokens).toEqual([
      {
        type: "link",
        label: "Consentimiento",
        href: "consentimiento-geolocalizacion.md",
      },
    ]);
  });

  it("mantiene /privacidad fuera del middleware, separa la política y el aviso vigentes sin servir borradores locales", () => {
    const middlewareSrc = fs.readFileSync(path.resolve(process.cwd(), "src/middleware.ts"), "utf8");
    expect(middlewareSrc).not.toContain("/privacidad");

    const publicRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/privacidad/page.tsx"),
      "utf8",
    );
    expect(publicRouteSrc).toContain('slug="privacidad"');

    const legacyRouteSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/app/legal/privacidad/page.tsx"),
      "utf8",
    );
    expect(legacyRouteSrc).toContain('slug="aviso"');

    const viewSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/legal-document-view.tsx"),
      "utf8",
    );
    expect(viewSrc).toContain(
      'if (href.endsWith("politica-tratamiento-datos.md")) return "/privacidad"',
    );
    expect(viewSrc).toContain('data-testid="legal-pending-field"');
    expect(viewSrc).toContain('data-testid="legal-document-unavailable"');
    expect(viewSrc).not.toContain("readLegalMarkdown(");

    const filesWithPrivacyLink = [
      "src/components/domigoo-shell.tsx",
      "src/components/role-auth-card.tsx",
      "src/components/client-portal.tsx",
      "src/components/restaurant-portal.tsx",
      "src/components/courier-portal.tsx",
    ];
    for (const relPath of filesWithPrivacyLink) {
      const content = fs.readFileSync(path.resolve(process.cwd(), relPath), "utf8");
      expect(content).toContain('href="/privacidad"');
      expect(content).not.toContain('href="/legal/privacidad"');
    }
  });
});
