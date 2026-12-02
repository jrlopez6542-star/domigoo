// ORDEN 045 (L4-C) + resumen del aviso de ORDEN 041 en la página pública de seguimiento.
//
// Identificación del proveedor: DOMIGOO como intermediario tecnológico y, SOLO si están
// configurados, el nombre del responsable y el canal de contacto. Nunca se escriben datos
// personales reales en el código: vienen de variables de entorno del servidor web
// (documentadas en docs/entorno.md, sección ORDEN 045). Si una variable falta o no tiene el
// formato esperado, la línea se omite (decisión L1a: no inventar identificación ni canales).
//
// Variables (solo servidor web, cualquier entorno; ninguna es secreta, pero NO se crean en
// Vercel sin autorización expresa del propietario):
// - LEGAL_RESPONSIBLE_NAME: nombre del responsable del tratamiento tal como se publique.
//   Texto plano de 3 a 120 caracteres, sin saltos de línea ni etiquetas.
// - LEGAL_CONTACT_EMAIL: correo de contacto para consultas y reclamos (forma usuario@dominio).
// - LEGAL_CONTACT_PHONE: teléfono o WhatsApp de contacto en formato E.164 (+57...).

export const SIC_URL = "https://www.sic.gov.co";
export const PRIVACY_NOTICE_ROUTE = "/legal/privacidad";

export type ProviderIdentity = {
  readonly responsibleName: string | null;
  readonly contactEmail: string | null;
  readonly contactPhone: string | null;
};

const MARKUP = /[<>]/;

function hasControlChar(value: string): boolean {
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    if (code < 0x20 || code === 0x7f) {
      return true;
    }
  }
  return false;
}
const EMAIL = /^[^\s@<>]{1,64}@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+$/;
const E164 = /^\+[1-9]\d{7,14}$/;

function cleanName(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  if (value.length < 3 || value.length > 120 || MARKUP.test(value) || hasControlChar(value)) {
    return null;
  }
  return value;
}

function cleanEmail(raw: string | undefined): string | null {
  const value = raw?.trim() ?? "";
  return value.length <= 254 && EMAIL.test(value) ? value : null;
}

function cleanPhone(raw: string | undefined): string | null {
  const value = raw?.trim().replace(/[\s-]/g, "") ?? "";
  return E164.test(value) ? value : null;
}

export function readProviderIdentity(
  env: Record<string, string | undefined> = process.env,
): ProviderIdentity {
  return {
    responsibleName: cleanName(env["LEGAL_RESPONSIBLE_NAME"]),
    contactEmail: cleanEmail(env["LEGAL_CONTACT_EMAIL"]),
    contactPhone: cleanPhone(env["LEGAL_CONTACT_PHONE"]),
  };
}

export function hasContactChannel(identity: ProviderIdentity): boolean {
  return identity.contactEmail !== null || identity.contactPhone !== null;
}

/** El enlace a la política solo aparece si hay un PRIVACY_NOTICE vigente (PUBLISHED). */
export function isPrivacyNoticePublished(documents: unknown): boolean {
  if (!Array.isArray(documents)) {
    return false;
  }
  return documents.some(
    (doc) =>
      typeof doc === "object" &&
      doc !== null &&
      (doc as Record<string, unknown>)["kind"] === "PRIVACY_NOTICE",
  );
}

export const TRACKING_NOTICE_TEXT = {
  intermediary:
    "DOMIGOO es una plataforma tecnológica de intermediación: pone en contacto al restaurante con domiciliarios independientes. La compra de la comida la acuerdas directamente con el restaurante, que responde por ella. El domicilio se lo pagas directamente al domiciliario. DOMIGOO no cobra ni recibe dinero.",
  restaurantClaims:
    "Para presentar una queja o reclamo puedes pedir a DOMIGOO, por el canal de contacto, el nombre o razón social, el documento, la dirección de notificaciones y el teléfono del restaurante.",
  customerData:
    "El restaurante obtuvo tu nombre, teléfono y dirección al atender tu pedido por WhatsApp, declaró haberte informado y responde por haberlos obtenido de forma legítima. Se usan solo para coordinar este domicilio.",
  sic: "Si tienes una queja sobre tu compra, primero acude al restaurante. También puedes acudir a la Superintendencia de Industria y Comercio (SIC), autoridad de protección al consumidor.",
} as const;
