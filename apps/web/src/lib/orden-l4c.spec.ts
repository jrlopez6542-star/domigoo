// L4-C (ORDEN 045 + resumen 041, ORDEN 049). Datos ficticios únicamente.
import fs from "node:fs";
import path from "node:path";
import {
  assignmentExplanation,
  formatDistance,
  formatDuration,
  readAssignmentPolicy,
} from "./assignment-transparency.js";
import {
  hasContactChannel,
  isPrivacyNoticePublished,
  readProviderIdentity,
  SIC_URL,
  TRACKING_NOTICE_TEXT,
} from "./tracking-notices.js";

const root = path.resolve(process.cwd(), "src");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");

describe("ORDEN 045: identificación del proveedor en el seguimiento", () => {
  it("sin configuración no muestra nombre ni canal (no se inventan datos)", () => {
    const id = readProviderIdentity({});
    expect(id).toEqual({ responsibleName: null, contactEmail: null, contactPhone: null });
    expect(hasContactChannel(id)).toBe(false);
  });

  it("toma nombre y contacto de la configuración y valida el formato", () => {
    const id = readProviderIdentity({
      LEGAL_RESPONSIBLE_NAME: "  Persona Ficticia de Prueba ",
      LEGAL_CONTACT_EMAIL: "contacto@example.invalid",
      LEGAL_CONTACT_PHONE: "+57 300 000 0000",
    });
    expect(id).toEqual({
      responsibleName: "Persona Ficticia de Prueba",
      contactEmail: "contacto@example.invalid",
      contactPhone: "+573000000000",
    });
    expect(hasContactChannel(id)).toBe(true);
  });

  it("descarta valores mal formados o con marcado", () => {
    const id = readProviderIdentity({
      LEGAL_RESPONSIBLE_NAME: "<script>x</script>",
      LEGAL_CONTACT_EMAIL: "no-es-correo",
      LEGAL_CONTACT_PHONE: "3000000000",
    });
    expect(id).toEqual({ responsibleName: null, contactEmail: null, contactPhone: null });
    expect(readProviderIdentity({ LEGAL_RESPONSIBLE_NAME: "Ab\nCd" }).responsibleName).toBeNull();
  });

  it("solo enlaza la política si hay un PRIVACY_NOTICE vigente", () => {
    expect(isPrivacyNoticePublished(undefined)).toBe(false);
    expect(isPrivacyNoticePublished([{ kind: "TERMS" }])).toBe(false);
    expect(isPrivacyNoticePublished([{ kind: "TERMS" }, { kind: "PRIVACY_NOTICE" }])).toBe(true);
  });

  it("los textos declaran intermediación, sin dinero y con la SIC", () => {
    expect(TRACKING_NOTICE_TEXT.intermediary).toContain("intermediación");
    expect(TRACKING_NOTICE_TEXT.intermediary).toContain("no cobra ni recibe dinero");
    expect(TRACKING_NOTICE_TEXT.customerData).toContain("WhatsApp");
    expect(TRACKING_NOTICE_TEXT.sic).toContain("Superintendencia de Industria y Comercio");
    expect(SIC_URL).toBe("https://www.sic.gov.co");
  });

  it("la página de seguimiento no trae datos personales escritos en el código ni montos", () => {
    const page = read("app/tracking/[token]/page.tsx");
    const notices = read("lib/tracking-notices.ts");
    for (const src of [page, notices]) {
      expect(src).not.toMatch(/@gmail\.com|\+57\s?3\d{2}\s?\d{3}\s?\d{4}|\b1\d{9}\b/);
    }
    expect(page).not.toMatch(/deliveryFeeCop|agreedFeeCop|minimumFeeCop/);
    expect(page).toContain('data-testid="tracking-legal-notices"');
    expect(page).toContain('fetchPublishedLegalDocument("PRIVACY_POLICY")');
  });
});

describe("ORDEN 049: transparencia de asignación", () => {
  const policy = readAssignmentPolicy({
    published: true,
    offerRadiusMeters: 3000,
    directOfferTtlSeconds: 90,
    openOfferTtlSeconds: 45,
    seekingTtlSeconds: 600,
    maxOffersPerWave: 5,
    locationFreshnessSeconds: 120,
  });

  it("formatea distancias y tiempos", () => {
    expect(formatDistance(3000)).toBe("3 km");
    expect(formatDistance(2500)).toBe("2,5 km");
    expect(formatDistance(800)).toBe("800 m");
    expect(formatDuration(45)).toBe("45 s");
    expect(formatDuration(90)).toBe("1,5 min");
    expect(formatDuration(600)).toBe("10 min");
  });

  it("explica los criterios reales con los valores de la política publicada", () => {
    const text = JSON.stringify(assignmentExplanation(policy));
    expect(text).toContain("a máximo 3 km");
    expect(text).toContain("máximo de 5 domiciliarios");
    expect(text).toContain("más cercano");
    expect(text).toContain("El primero que acepta");
    expect(text).toContain("vence en 45 s");
    expect(text).toContain("vence en 1,5 min");
    expect(text).toContain("en 10 min, el pedido vence");
    expect(text).toContain("últimos 2 min");
    expect(text).toContain("no usa calificaciones");
    expect(text).toContain("DOMIGOO no cobra ni recibe dinero");
  });

  it("sin política publicada no inventa cifras", () => {
    expect(readAssignmentPolicy({ published: false })).toEqual({ published: false });
    expect(readAssignmentPolicy({ published: true, offerRadiusMeters: "3" })).toEqual({
      published: false,
    });
    const text = JSON.stringify(assignmentExplanation({ published: false }));
    expect(text).not.toMatch(/\d+ (km|m|s|min)\b/);
  });

  it("el portal del domiciliario muestra la sección y consulta la política publicada", () => {
    const src = read("components/courier-portal.tsx");
    expect(src).toContain('callProxy<unknown>("couriers/assignment-policy", "GET")');
    expect(src).toContain('data-testid="courier-assignment-info"');
    expect(src).toContain("<CourierAssignmentInfoSection />");
  });
});
