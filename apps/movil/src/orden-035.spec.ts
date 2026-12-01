import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const appTsxPath = path.resolve(__dirname, "./App.tsx");

describe("ORDEN 035 (D06a) - Texto fiel al modelo en app móvil", () => {
  it("App.tsx no promete catálogo ni carrito y orienta al pedido por WhatsApp", () => {
    const tsx = readFileSync(appTsxPath, "utf8");
    const lower = tsx.toLowerCase();
    expect(lower).not.toContain("catálogo");
    expect(lower).not.toContain("catalogo");
    expect(lower).not.toContain("carrito");
    expect(tsx).toContain("Pide por WhatsApp directo a tu restaurante");
  });
});
