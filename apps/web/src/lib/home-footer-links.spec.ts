import { readFileSync } from "node:fs";
import path from "node:path";

// Pie de la portada: los enlaces públicos no deben mandar al visitante anónimo al acceso.
function readSource(relative: string): string {
  return readFileSync(path.join(process.cwd(), relative), "utf8");
}

function ecosystemStrip(home: string): string {
  const start = home.indexOf('className="dg-ecosystem-strip"');
  const end = home.indexOf("</section>", start);
  expect(start).toBeGreaterThanOrEqual(0);
  expect(end).toBeGreaterThan(start);
  return home.slice(start, end);
}

function itemByTestId(strip: string, testId: string): string {
  const idx = strip.indexOf(`data-testid="${testId}"`);
  expect(idx).toBeGreaterThanOrEqual(0);
  const open = Math.max(strip.lastIndexOf("<Link", idx), strip.lastIndexOf("<button", idx));
  const closeLink = strip.indexOf("</Link>", idx);
  const closeButton = strip.indexOf("</button>", idx);
  const candidates = [closeLink, closeButton].filter((n) => n >= 0);
  return strip.slice(open, Math.min(...candidates));
}

describe("Pie de la portada — enlaces a entradas públicas sin sesión", () => {
  const home = readSource("src/components/home-landing.tsx");
  const strip = ecosystemStrip(home);

  it("«Pedidos» y «Restaurantes» apuntan al directorio público con la constante", () => {
    for (const id of ["home-eco-pedidos", "home-eco-restaurantes"]) {
      const item = itemByTestId(strip, id);
      expect(item).toMatch(/^<Link\s+href=\{PUBLIC_RESTAURANT_DIRECTORY_PATH\}/);
    }
  });

  it("«Seguimiento» abre el formulario público de la tarjeta «Seguir pedido», no /cliente/seguir", () => {
    const item = itemByTestId(strip, "home-eco-seguimiento");
    expect(item).toMatch(/^<button\s+type="button"/);
    expect(item).toContain("onClick={openTrackingFromFooter}");
    expect(item).toContain('aria-controls="home-tracking-form"');
    expect(home).toMatch(/function openTrackingFromFooter\(\) \{\s*setTrackingOpen\(true\);/);
    expect(home).toContain('id="home-tracking-form"');
    // El formulario consulta el seguimiento público /tracking/<token>.
    expect(home).toContain("router.push(`/tracking/${encodeURIComponent(token)}`)");
  });

  it("ningún elemento del pie lleva a rutas privadas de /cliente sin decirlo", () => {
    expect(strip).not.toContain('href="/cliente/seguir"');
    expect(strip).not.toContain('href="/restaurante"');
    const privateCliente = Array.from(strip.matchAll(/href="\/cliente"/g));
    expect(privateCliente).toHaveLength(1);
  });

  it("los accesos por rol (Clientes, Domiciliarios) se rotulan «Ingresar»", () => {
    const clientes = itemByTestId(strip, "home-eco-clientes");
    expect(clientes).toContain('href="/cliente"');
    expect(clientes).toContain('aria-label="Clientes: ingresar"');
    expect(clientes).toContain(">Ingresar</span>");
    const domi = itemByTestId(strip, "home-eco-domiciliarios");
    expect(domi).toContain('href="/domiciliario"');
    expect(domi).toContain('aria-label="Domiciliarios: ingresar"');
    expect(domi).toContain(">Ingresar</span>");
  });

  it("el botón del pie conserva el objetivo táctil de 44px y la tipografía del pie", () => {
    const css = readSource("src/styles/domigoo.css");
    const base = /\.dg-ecosystem-item\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(base).toMatch(/min-height:\s*44px/);
    const button = /button\.dg-ecosystem-item\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(button).toMatch(/width:\s*100%/);
    expect(button).not.toMatch(/(^|\s)font:/);
  });
});
