import fs from "node:fs";
import path from "node:path";
import { ProxyError } from "./api-client.js";
import {
  buildCourierWhatsAppHref,
  buildCourierWhatsAppMessage,
  buildGoogleMapsDirectionsHref,
  buildTelHref,
  canCourierCancelOrder,
  canCourierSeeDropoffActions,
  canCourierSeePickupActions,
  COURIER_CANCEL_ALREADY_PICKED_UP_MESSAGE,
  COURIER_CANCEL_MAX_REASON_LENGTH,
  formatPickupHeading,
  resolveCourierCancelError,
  validateCourierCancelReason,
} from "./courier-delivery-links.js";

describe("ORDEN 056 — Helpers puros de contacto, mapa, visibilidad por estado y cancelación del domiciliario", () => {
  it("1) buildTelHref normaliza +57, 57 y móvil de 10 dígitos con espacios/guiones y devuelve null si falta o es inválido", () => {
    expect(buildTelHref("+573001234567")).toBe("tel:+573001234567");
    expect(buildTelHref("+57 300 123-4567")).toBe("tel:+573001234567");
    expect(buildTelHref("57 315-987-6543")).toBe("tel:+573159876543");
    expect(buildTelHref("310 555 0199")).toBe("tel:+573105550199");

    expect(buildTelHref(null)).toBeNull();
    expect(buildTelHref(undefined)).toBeNull();
    expect(buildTelHref("")).toBeNull();
    expect(buildTelHref("12345")).toBeNull();
    expect(buildTelHref("+1 555 123 4567")).toBeNull();
    expect(buildTelHref("abc-3001234567")).toBeNull();
  });

  it("2) buildCourierWhatsAppHref arma wa.me con dígitos 57 y mensaje codificado con referencia, o null si no hay teléfono válido", () => {
    expect(buildCourierWhatsAppMessage("DMG-056")).toBe(
      "Hola, soy el domiciliario de DOMIGOO del pedido DMG-056",
    );
    expect(buildCourierWhatsAppMessage("  ")).toBe("Hola, soy el domiciliario de DOMIGOO");

    const href = buildCourierWhatsAppHref("+57 300-123 4567", "DMG-056");
    expect(href).toBe(
      `https://wa.me/573001234567?text=${encodeURIComponent(
        "Hola, soy el domiciliario de DOMIGOO del pedido DMG-056",
      )}`,
    );
    expect(href).not.toContain("https://wa.me/+");

    expect(buildCourierWhatsAppHref("315-987-6543", "REF 99")).toBe(
      `https://wa.me/573159876543?text=${encodeURIComponent(
        "Hola, soy el domiciliario de DOMIGOO del pedido REF 99",
      )}`,
    );

    expect(buildCourierWhatsAppHref(null, "DMG-056")).toBeNull();
    expect(buildCourierWhatsAppHref("no-es-telefono", "DMG-056")).toBeNull();
  });

  it("3) buildGoogleMapsDirectionsHref genera URL estándar sin clave de API y devuelve null ante coordenadas ausentes o inválidas", () => {
    expect(buildGoogleMapsDirectionsHref(4.9655, -73.9132)).toBe(
      "https://www.google.com/maps/dir/?api=1&destination=4.9655,-73.9132&travelmode=driving",
    );
    expect(buildGoogleMapsDirectionsHref(null, -73.9132)).toBeNull();
    expect(buildGoogleMapsDirectionsHref(4.9655, undefined)).toBeNull();
    expect(buildGoogleMapsDirectionsHref(Number.NaN, -73.9132)).toBeNull();
    expect(buildGoogleMapsDirectionsHref(95, -73.9132)).toBeNull();
    expect(buildGoogleMapsDirectionsHref(4.9655, -200)).toBeNull();
  });

  it("4) visibilidad por estado: recogida y cancelación solo antes de PICKED_UP; entrega desde ACCEPTED hasta antes de terminal", () => {
    for (const s of ["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP"]) {
      expect(canCourierSeePickupActions(s)).toBe(true);
      expect(canCourierSeeDropoffActions(s)).toBe(true);
      expect(canCourierCancelOrder(s)).toBe(true);
    }

    for (const s of ["PICKED_UP", "AT_DROPOFF"]) {
      expect(canCourierSeePickupActions(s)).toBe(false);
      expect(canCourierSeeDropoffActions(s)).toBe(true);
      expect(canCourierCancelOrder(s)).toBe(false);
    }

    for (const s of [
      "DRAFT",
      "SEEKING_COURIER",
      "DELIVERED",
      "EXPIRED",
      "CANCELLED_RESTAURANT",
      "CANCELLED_COURIER",
      "CANCELLED_ADMIN",
      "FAILED",
      "",
    ]) {
      expect(canCourierSeePickupActions(s)).toBe(false);
      expect(canCourierSeeDropoffActions(s)).toBe(false);
      expect(canCourierCancelOrder(s)).toBe(false);
    }
  });

  it("5) validación de motivo, mensaje 422 y encabezado de recogida", () => {
    expect(validateCourierCancelReason("   ")).toEqual({
      ok: false,
      message: "Escribe un motivo breve para soltar el pedido.",
    });
    expect(validateCourierCancelReason("  Pinchazo en la moto  ")).toEqual({
      ok: true,
      reason: "Pinchazo en la moto",
    });
    expect(validateCourierCancelReason("a".repeat(COURIER_CANCEL_MAX_REASON_LENGTH + 1)).ok).toBe(
      false,
    );

    expect(resolveCourierCancelError(new ProxyError("invalid", 422))).toBe(
      COURIER_CANCEL_ALREADY_PICKED_UP_MESSAGE,
    );
    expect(resolveCourierCancelError(new ProxyError("Server error", 500))).not.toContain("500");

    expect(formatPickupHeading("Asadero Tocancipá", "Sede Centro")).toBe(
      "Asadero Tocancipá · Sede Centro",
    );
    expect(formatPickupHeading("Asadero Tocancipá", "Asadero Tocancipá")).toBe("Asadero Tocancipá");
    expect(formatPickupHeading(null, "Sede Centro")).toBe("Sede Centro");
    expect(formatPickupHeading(null, null)).toBe("Restaurante por confirmar");
  });

  it("6) tracking-share.ts y courier-delivery-links.ts reutilizan el normalizador compartido phone-co.ts sin duplicarlo", () => {
    const trackingSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/tracking-share.ts"),
      "utf8",
    );
    const courierLinksSource = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/courier-delivery-links.ts"),
      "utf8",
    );

    expect(trackingSource).toContain('from "./phone-co"');
    expect(courierLinksSource).toContain('from "./phone-co"');
    expect(trackingSource).not.toContain("export function normalizeColombianWhatsAppPhone(");
  });
});
