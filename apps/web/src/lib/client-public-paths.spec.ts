import { readFileSync } from "node:fs";
import path from "node:path";
import {
  isPublicClientPath,
  PUBLIC_CLIENT_PATHS,
  PUBLIC_RESTAURANT_DIRECTORY_PATH,
} from "./client-public-paths";

function readSource(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

describe("D13 — Pedir comida abre el directorio público sin sesión", () => {
  it("la lista de rutas públicas de /cliente es cerrada y contiene solo el directorio", () => {
    expect(PUBLIC_CLIENT_PATHS).toEqual(["/cliente/pedir"]);
    expect(PUBLIC_RESTAURANT_DIRECTORY_PATH).toBe("/cliente/pedir");
  });

  it("reconoce el directorio (con o sin barra final) y ninguna otra ruta de /cliente", () => {
    expect(isPublicClientPath("/cliente/pedir")).toBe(true);
    expect(isPublicClientPath("/cliente/pedir/")).toBe(true);
    for (const privatePath of [
      "/cliente",
      "/cliente/",
      "/cliente/seguir",
      "/cliente/tarifa",
      "/cliente/cuenta",
      "/cliente/pedir/otro",
      "/cliente/pedir2",
      "/cliente/pedirx",
      "/cliente/../cliente/cuenta",
      "/restaurante/pedir",
      "/cliente/PEDIR",
      "",
    ]) {
      expect(isPublicClientPath(privatePath)).toBe(false);
    }
    expect(isPublicClientPath(null)).toBe(false);
    expect(isPublicClientPath(undefined)).toBe(false);
  });

  it("la tarjeta «Pedir comida» de la portada apunta al directorio y no a /cliente", () => {
    const home = readSource("src/components/home-landing.tsx");
    const card =
      /<Link\s+href=\{([^}]+)\}\s+className="dg-home-card"\s+data-testid="home-card-pedir"/.exec(
        home,
      );
    expect(card).not.toBeNull();
    expect(card?.[1]).toBe("PUBLIC_RESTAURANT_DIRECTORY_PATH");
    expect(home).not.toMatch(
      /href="\/cliente"\s+className="dg-home-card"\s+data-testid="home-card-pedir"/,
    );
  });

  it("el portal solo salta la redirección a /cliente en rutas públicas y mantiene la de las demás", () => {
    const portal = readSource("src/components/client-portal.tsx");
    expect(portal).toMatch(/pathname !== "\/cliente"\s*&&\s*!isPublicClientPath\(pathname\)/);
    expect(portal).toContain('router.replace("/cliente")');
    expect(portal).toContain("if (isPublicClientPath(pathname))");
  });

  it("el middleware conserva la redirección por rol (no se añadió ninguna excepción pública)", () => {
    const middleware = readSource("src/middleware.ts");
    expect(middleware).toContain("NextResponse.redirect(target)");
    expect(middleware).not.toContain("/cliente/pedir");
  });
});
