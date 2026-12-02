import fs from "node:fs";
import path from "node:path";
import {
  buildAbsoluteTrackingUrl,
  buildTrackingWhatsAppMessage,
  buildTrackingWhatsAppUrl,
  normalizeColombianWhatsAppPhone,
  resolveTrackingShareBusinessName,
} from "./tracking-share.js";

describe("ORDEN 053 — URL absoluta de seguimiento, copiar y enviar por WhatsApp", () => {
  it("1) buildAbsoluteTrackingUrl arma URL absoluta para preview y producción y codifica el token", () => {
    expect(
      buildAbsoluteTrackingUrl("https://domigoo-web-git-feat-preview.vercel.app", "trk_abc123"),
    ).toBe("https://domigoo-web-git-feat-preview.vercel.app/tracking/trk_abc123");

    expect(buildAbsoluteTrackingUrl("https://domigoo.co/", "trk_prod999")).toBe(
      "https://domigoo.co/tracking/trk_prod999",
    );

    expect(buildAbsoluteTrackingUrl("http://127.0.0.1:3000", "trk a/b+c?d=1&e=2")).toBe(
      "http://127.0.0.1:3000/tracking/trk%20a%2Fb%2Bc%3Fd%3D1%26e%3D2",
    );

    expect(buildAbsoluteTrackingUrl("", "trk_1")).toBe("");
    expect(buildAbsoluteTrackingUrl("https://domigoo.co", "   ")).toBe("");
  });

  it("2) normalizeColombianWhatsAppPhone acepta +57, 57 y 10 dígitos móviles con o sin espacios/guiones", () => {
    expect(normalizeColombianWhatsAppPhone("+573001234567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("+57 300 123-4567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("573001234567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("57 300-123-4567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("3001234567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("300 123 4567")).toBe("573001234567");
    expect(normalizeColombianWhatsAppPhone("315-987-6543")).toBe("573159876543");

    // Inválidos o ausentes -> null
    expect(normalizeColombianWhatsAppPhone(null)).toBeNull();
    expect(normalizeColombianWhatsAppPhone(undefined)).toBeNull();
    expect(normalizeColombianWhatsAppPhone("")).toBeNull();
    expect(normalizeColombianWhatsAppPhone("12345")).toBeNull();
    expect(normalizeColombianWhatsAppPhone("+1 555 123 4567")).toBeNull();
    expect(normalizeColombianWhatsAppPhone("2001234567")).toBeNull();
    expect(normalizeColombianWhatsAppPhone("+57 300 123 456")).toBeNull();
    expect(normalizeColombianWhatsAppPhone("300 123 4567 ext 2")).toBeNull();
  });

  it("3) buildTrackingWhatsAppUrl arma wa.me con teléfono normalizado o wa.me/?text=, nombre presente o ausente y text codificado", () => {
    const trackingUrl = "https://preview.example.invalid/tracking/trk%2F053";

    expect(buildTrackingWhatsAppMessage(trackingUrl, "Arepa & Café")).toBe(
      `Hola, sigue tu pedido de Arepa & Café aquí: ${trackingUrl}`,
    );
    expect(buildTrackingWhatsAppMessage(trackingUrl, null)).toBe(
      `Hola, sigue tu pedido aquí: ${trackingUrl}`,
    );
    expect(buildTrackingWhatsAppMessage(trackingUrl, "   ")).toBe(
      `Hola, sigue tu pedido aquí: ${trackingUrl}`,
    );

    const withPhoneAndName = buildTrackingWhatsAppUrl({
      trackingUrl,
      customerPhone: "+57 300 123-4567",
      businessName: "Arepa & Café",
    });
    expect(withPhoneAndName).toBe(
      `https://wa.me/573001234567?text=${encodeURIComponent(
        `Hola, sigue tu pedido de Arepa & Café aquí: ${trackingUrl}`,
      )}`,
    );
    expect(withPhoneAndName).not.toContain("https://wa.me/+");
    expect(withPhoneAndName).toContain("Arepa%20%26%20Caf%C3%A9");

    const withoutPhone = buildTrackingWhatsAppUrl({
      trackingUrl,
      customerPhone: null,
      businessName: "Sede Centro",
    });
    expect(withoutPhone).toBe(
      `https://wa.me/?text=${encodeURIComponent(
        `Hola, sigue tu pedido de Sede Centro aquí: ${trackingUrl}`,
      )}`,
    );

    const invalidPhoneNoName = buildTrackingWhatsAppUrl({
      trackingUrl,
      customerPhone: "no-valido",
      businessName: "",
    });
    expect(invalidPhoneNoName).toBe(
      `https://wa.me/?text=${encodeURIComponent(`Hola, sigue tu pedido aquí: ${trackingUrl}`)}`,
    );
  });

  it("4) resolveTrackingShareBusinessName prioriza restaurante visible y respalda con nombre de sucursal", () => {
    expect(
      resolveTrackingShareBusinessName({
        restaurantName: "Asadero Tocancipá",
        branchName: "Sede Principal",
      }),
    ).toBe("Asadero Tocancipá");
    expect(
      resolveTrackingShareBusinessName({
        restaurantName: "  ",
        branchName: "Sede Principal",
      }),
    ).toBe("Sede Principal");
    expect(resolveTrackingShareBusinessName({})).toBeNull();
  });

  it("5) restaurant-portal.tsx usa window.location.origin sin fijar dominios, no usa el customerPhone del formulario de publicación y ofrece respaldo de selección", () => {
    const helperSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/tracking-share.ts"),
      "utf8",
    );
    const portalSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/restaurant-portal.tsx"),
      "utf8",
    );

    // Sin dominio fijo ni variable de entorno nueva
    expect(helperSource).not.toMatch(/vercel\.app|process\.env/i);
    expect(portalSource).not.toMatch(/vercel\.app|NEXT_PUBLIC_SITE_URL|NEXT_PUBLIC_WEB_URL/i);

    // Usa window.location.origin con el helper puro y nunca guarda la ruta relativa
    expect(portalSource).toContain("buildAbsoluteTrackingUrl(window.location.origin, res.token)");
    expect(portalSource).not.toContain("setTrackingUrl(`/tracking/");

    // OrderView declara customerPhone y la generación consulta GET orders/:id sin leer el estado del formulario
    expect(portalSource).toMatch(/type OrderView = \{[\s\S]*?customerPhone\?: string \| null;/);
    const handleCreateSection = portalSource.slice(
      portalSource.indexOf("async function handleCreateTrackingLink"),
      portalSource.indexOf("async function handleCancelOrder"),
    );
    expect(handleCreateSection).toContain("orderView?.id === id");
    expect(handleCreateSection).toContain("`orders/${encodeURIComponent(id)}`");
    expect(handleCreateSection).not.toMatch(/\bsetTrackingSharePhone\(customerPhone\)/);

    // No reutiliza buildWhatsAppUrl del directorio público
    expect(portalSource).not.toContain("buildWhatsAppUrl");
    expect(portalSource).toContain("buildTrackingWhatsAppUrl");

    // Botones con target/rel seguros, respaldo de selección y mensaje accesible
    expect(portalSource).toContain('target="_blank"');
    expect(portalSource).toContain('rel="noopener noreferrer"');
    expect(portalSource).toContain("clipboard?.writeText");
    expect(portalSource).toContain("range.selectNodeContents(linkEl)");
    expect(portalSource).toContain('role="status"');
  });
});
