import { TransactionalEmailError } from "./email.errors.js";
import { escapeHtml, sanitizeHeaderText, validateSafeHttpsUrl } from "./email.validation.js";

// Paleta oficial DOMIGOO / Futuro Urbano (packages/brand/src/tokens.ts)
const BRAND = {
  indigo: "#29243E",
  indigoDeep: "#1B172A",
  turquoise: "#79D5D0",
  turquoiseText: "#0E7C77",
  canvas: "#F5F7FA",
  surface: "#FFFFFF",
  textPrimary: "#29243E",
  textMuted: "#544E6B",
  border: "#D9DEE8",
} as const;

export type TransactionalEmailTemplateInput =
  | {
      readonly template: "SECURITY_ALERT";
      readonly title: string;
      readonly summary: string;
      readonly occurredAtBogota: string;
      readonly guidance?: string;
    }
  | {
      readonly template: "OPERATIONAL_ALERT";
      readonly title: string;
      readonly referenceCode: string;
      readonly summary: string;
      readonly nextStep?: string;
    }
  | {
      readonly template: "ACCOUNT_ACTION_LINK";
      readonly title: string;
      readonly summary: string;
      readonly actionLabel: string;
      readonly actionUrl: string;
      readonly expiresInMinutes: number;
    };

export type RenderedTransactionalEmail = {
  readonly template: TransactionalEmailTemplateInput["template"];
  readonly subject: string;
  readonly html: string;
  readonly text: string;
};

function renderShell(input: {
  appName: string;
  eyebrow: string;
  title: string;
  bodyHtml: string;
  footerNote: string;
}): string {
  const safeAppName = escapeHtml(input.appName);
  const safeEyebrow = escapeHtml(input.eyebrow);
  const safeTitle = escapeHtml(input.title);
  const safeFooter = escapeHtml(input.footerNote);

  return [
    "<!DOCTYPE html>",
    '<html lang="es-CO">',
    "<head>",
    '<meta charset="utf-8" />',
    '<meta name="viewport" content="width=device-width, initial-scale=1.0" />',
    `<title>${safeTitle}</title>`,
    "</head>",
    `<body style="margin:0;padding:0;background-color:${BRAND.canvas};font-family:Inter,Arial,sans-serif;color:${BRAND.textPrimary};">`,
    '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="padding:24px 12px;">',
    '<tr><td align="center">',
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background-color:${BRAND.surface};border:1px solid ${BRAND.border};border-radius:16px;overflow:hidden;">`,
    `<tr><td style="background-color:${BRAND.indigo};padding:20px 24px;border-bottom:4px solid ${BRAND.turquoise};">`,
    `<p style="margin:0;font-family:Montserrat,Arial,sans-serif;font-size:18px;font-weight:700;letter-spacing:0.06em;color:#FFFFFF;">${safeAppName}</p>`,
    `<p style="margin:4px 0 0;font-size:12px;color:${BRAND.turquoise};">${safeEyebrow}</p>`,
    "</td></tr>",
    '<tr><td style="padding:24px;">',
    `<h1 style="margin:0 0 12px;font-family:Montserrat,Arial,sans-serif;font-size:20px;line-height:1.3;color:${BRAND.indigoDeep};">${safeTitle}</h1>`,
    input.bodyHtml,
    "</td></tr>",
    `<tr><td style="padding:16px 24px;background-color:${BRAND.canvas};border-top:1px solid ${BRAND.border};font-size:12px;line-height:1.5;color:${BRAND.textMuted};">`,
    `<p style="margin:0;">${safeFooter}</p>`,
    `<p style="margin:6px 0 0;">${safeAppName} · Tocancipá, Cundinamarca · Correo transaccional automático (no publicitario).</p>`,
    "</td></tr>",
    "</table>",
    "</td></tr>",
    "</table>",
    "</body>",
    "</html>",
  ].join("");
}

function requireNonEmptyText(value: string, fieldName: string, maxLength: number): string {
  const clean = sanitizeHeaderText(value, maxLength);
  if (clean.length === 0) {
    throw new TransactionalEmailError(
      "EMAIL_INVALID_TEMPLATE_INPUT",
      `El campo ${fieldName} es obligatorio para la plantilla de correo`,
    );
  }
  return clean;
}

export function renderTransactionalEmailTemplate(
  input: TransactionalEmailTemplateInput,
  appName = "DOMIGOO",
): RenderedTransactionalEmail {
  const cleanAppName = sanitizeHeaderText(appName, 40) || "DOMIGOO";

  if (input.template === "SECURITY_ALERT") {
    const title = requireNonEmptyText(input.title, "title", 120);
    const summary = requireNonEmptyText(input.summary, "summary", 500);
    const occurredAt = requireNonEmptyText(input.occurredAtBogota, "occurredAtBogota", 80);
    const guidance = input.guidance !== undefined ? sanitizeHeaderText(input.guidance, 300) : "";

    const bodyHtml = [
      `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:${BRAND.textPrimary};">${escapeHtml(summary)}</p>`,
      `<p style="margin:0 0 12px;font-size:13px;line-height:1.5;color:${BRAND.textMuted};"><strong>Fecha y hora (Colombia):</strong> ${escapeHtml(occurredAt)}</p>`,
      ...(guidance !== ""
        ? [
            `<p style="margin:0;font-size:14px;line-height:1.6;color:${BRAND.textPrimary};">${escapeHtml(guidance)}</p>`,
          ]
        : []),
    ].join("");

    const textLines = [
      `${cleanAppName} — Aviso de seguridad`,
      "",
      title,
      summary,
      `Fecha y hora (Colombia): ${occurredAt}`,
      ...(guidance !== "" ? ["", guidance] : []),
      "",
      "Si no reconoces esta actividad, comunícate de inmediato con soporte operativo de DOMIGOO.",
    ];

    return {
      template: input.template,
      subject: sanitizeHeaderText(`[${cleanAppName}] Seguridad: ${title}`, 160),
      html: renderShell({
        appName: cleanAppName,
        eyebrow: "Aviso de seguridad de cuenta",
        title,
        bodyHtml,
        footerNote:
          "Si no reconoces esta actividad, revisa tu cuenta y repórtalo al equipo operativo.",
      }),
      text: textLines.join("\n"),
    };
  }

  if (input.template === "OPERATIONAL_ALERT") {
    const title = requireNonEmptyText(input.title, "title", 120);
    const referenceCode = requireNonEmptyText(input.referenceCode, "referenceCode", 40);
    const summary = requireNonEmptyText(input.summary, "summary", 500);
    const nextStep = input.nextStep !== undefined ? sanitizeHeaderText(input.nextStep, 300) : "";

    const bodyHtml = [
      `<p style="margin:0 0 12px;font-size:13px;color:${BRAND.textMuted};">Referencia operativa: <strong style="color:${BRAND.indigo};">${escapeHtml(referenceCode)}</strong></p>`,
      `<p style="margin:0 0 12px;font-size:15px;line-height:1.6;color:${BRAND.textPrimary};">${escapeHtml(summary)}</p>`,
      ...(nextStep !== ""
        ? [
            `<p style="margin:0;font-size:14px;line-height:1.6;color:${BRAND.textPrimary};"><strong>Siguiente paso:</strong> ${escapeHtml(nextStep)}</p>`,
          ]
        : []),
    ].join("");

    const textLines = [
      `${cleanAppName} — Aviso operativo`,
      "",
      title,
      `Referencia operativa: ${referenceCode}`,
      summary,
      ...(nextStep !== "" ? ["", `Siguiente paso: ${nextStep}`] : []),
    ];

    return {
      template: input.template,
      subject: sanitizeHeaderText(`[${cleanAppName}] Operación (${referenceCode}): ${title}`, 160),
      html: renderShell({
        appName: cleanAppName,
        eyebrow: "Notificación operativa",
        title,
        bodyHtml,
        footerNote:
          "Este mensaje incluye únicamente referencias operativas sin datos personales innecesarios.",
      }),
      text: textLines.join("\n"),
    };
  }

  const title = requireNonEmptyText(input.title, "title", 120);
  const summary = requireNonEmptyText(input.summary, "summary", 500);
  const actionLabel = requireNonEmptyText(input.actionLabel, "actionLabel", 60);
  const safeUrl = validateSafeHttpsUrl(input.actionUrl);
  if (safeUrl === null) {
    throw new TransactionalEmailError(
      "EMAIL_INVALID_TEMPLATE_INPUT",
      "El enlace de acción debe ser una URL HTTPS válida",
    );
  }
  if (
    !Number.isInteger(input.expiresInMinutes) ||
    input.expiresInMinutes < 1 ||
    input.expiresInMinutes > 1440
  ) {
    throw new TransactionalEmailError(
      "EMAIL_INVALID_TEMPLATE_INPUT",
      "La expiración del enlace debe estar entre 1 y 1440 minutos",
    );
  }

  const expiryText =
    input.expiresInMinutes === 1
      ? "Este enlace vence en 1 minuto y es de uso personal."
      : `Este enlace vence en ${String(input.expiresInMinutes)} minutos y es de uso personal.`;

  const bodyHtml = [
    `<p style="margin:0 0 18px;font-size:15px;line-height:1.6;color:${BRAND.textPrimary};">${escapeHtml(summary)}</p>`,
    '<p style="margin:0 0 18px;">',
    `<a href="${escapeHtml(safeUrl)}" style="display:inline-block;padding:12px 20px;background-color:${BRAND.turquoiseText};color:#FFFFFF;text-decoration:none;font-weight:600;font-size:15px;border-radius:10px;">${escapeHtml(actionLabel)}</a>`,
    "</p>",
    `<p style="margin:0 0 10px;font-size:13px;line-height:1.5;color:${BRAND.textMuted};">${escapeHtml(expiryText)}</p>`,
    `<p style="margin:0;font-size:12px;line-height:1.5;color:${BRAND.textMuted};word-break:break-all;">Si el botón no abre, copia y pega este enlace en tu navegador: ${escapeHtml(safeUrl)}</p>`,
  ].join("");

  const textLines = [
    `${cleanAppName} — ${title}`,
    "",
    summary,
    "",
    `${actionLabel}: ${safeUrl}`,
    "",
    expiryText,
    "Nunca compartas este enlace con terceros.",
  ];

  return {
    template: input.template,
    subject: sanitizeHeaderText(`[${cleanAppName}] ${title}`, 160),
    html: renderShell({
      appName: cleanAppName,
      eyebrow: "Acción de cuenta",
      title,
      bodyHtml,
      footerNote: "Si no solicitaste esta acción, puedes ignorar este correo de forma segura.",
    }),
    text: textLines.join("\n"),
  };
}
