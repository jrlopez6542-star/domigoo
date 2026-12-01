import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const roleSelectorPath = path.resolve(__dirname, "../components/role-selector.tsx");
const domigooCssPath = path.resolve(__dirname, "../styles/domigoo.css");

describe("ORDEN 035 (D06a + UI registro) - Texto fiel al modelo y CSS sin solape táctil", () => {
  test("role-selector.tsx refleja el modelo real por WhatsApp sin prometer creación de órdenes ni catálogo/carrito", () => {
    const tsx = readFileSync(roleSelectorPath, "utf8");
    const normalized = tsx.replace(/\s+/g, " ");
    expect(normalized).toContain(
      "Pide por WhatsApp a tu restaurante, sigue tu domicilio en vivo y consulta la tarifa estimada.",
    );
    expect(normalized.toLowerCase()).not.toContain("prepara tus próximas órdenes");
    expect(normalized.toLowerCase()).not.toContain("carrito");
    expect(normalized.toLowerCase()).not.toContain("catálogo");
  });

  test("domigoo.css usa inline-flex >=44px en .dg-auth-form .dg-inline-link sin el padding vertical inline que solapaba filas", () => {
    const css = readFileSync(domigooCssPath, "utf8");
    const mobileIdx = css.indexOf(".dg-auth-form .dg-inline-link {");
    expect(mobileIdx).toBeGreaterThan(-1);
    const mobileBlock = css.slice(mobileIdx, css.indexOf("}", mobileIdx) + 1);
    expect(mobileBlock).toContain("display: inline-flex;");
    expect(mobileBlock).toContain("min-height: 44px;");
    expect(mobileBlock).toContain("min-width: 44px;");
    expect(mobileBlock).not.toContain("display: inline;");
    expect(mobileBlock).not.toContain("padding: 15px 0;");
  });
});
