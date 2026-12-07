import fs from "node:fs";
import path from "node:path";

describe("Misión 026 — Estabilidad de portales Web, D19 y endurecimiento Next", () => {
  it("1) courier-portal.tsx protege la hidratación de couriers/me contra campos ausentes", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "courier-portal.tsx"),
      "utf8",
    );
    expect(source).toContain('typeof raw.id === "string" ? raw.id : ""');
    expect(source).toContain('typeof raw.firstName === "string" ? raw.firstName : ""');
    expect(source).toContain('typeof raw.lastName === "string" ? raw.lastName : ""');
    expect(source).toContain('typeof raw.status === "string" ? raw.status : ""');
  });

  it("2) restaurant-portal.tsx limpia estado de consentimiento geo al cerrar sesión y evita doble envío", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "restaurant-portal.tsx"),
      "utf8",
    );
    expect(source).toMatch(/handleLoggedOut[\s\S]*setGeoConsentId\(null\)/);
    expect(source).toMatch(/handleLoggedOut[\s\S]*setGeoConsentDoc\(null\)/);
    expect(source).toContain('if (busyAction === "geo-consent")');
    expect(source).toContain('disabled={busyAction === "geo-consent" || loadingGeoDoc}');
  });

  it("3) role-auth-card.tsx recarga solo documentos exactos sin usar los metadatos de un error de registro", () => {
    const source = fs.readFileSync(
      path.join(process.cwd(), "src", "components", "role-auth-card.tsx"),
      "utf8",
    );
    expect(source).toContain("legal-documents/current/${kind}");
    expect(source).toContain("await loadCurrentLegalDocuments()");
    expect(source).not.toContain("extractCurrentDocumentsFromError");
  });

  it("4) next.config.mjs desactiva optimización de imágenes no utilizada (defensa en profundidad contra CVEs de sharp)", () => {
    const webCfg = fs.readFileSync(path.join(process.cwd(), "next.config.mjs"), "utf8");
    expect(webCfg).toContain("unoptimized: true");
  });
});
