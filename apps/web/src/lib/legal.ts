import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import type { PublicLegalKind } from "./current-legal";

export const LEGAL_DOC_MAP = {
  terminos: {
    file: "terminos-y-condiciones.md",
    title: "Términos y Condiciones",
    route: "/legal/terminos",
    kind: "TERMS",
  },
  privacidad: {
    file: "politica-tratamiento-datos.md",
    title: "Política de Tratamiento de Datos Personales",
    route: "/privacidad",
    kind: "PRIVACY_POLICY",
  },
  aviso: { title: "Aviso de privacidad", route: "/legal/privacidad", kind: "PRIVACY_NOTICE" },
  domiciliarios: {
    file: "terminos-domiciliarios.md",
    title: "Términos para Domiciliarios",
    route: "/legal/domiciliarios",
    kind: "TERMS_COURIER",
  },
  restaurantes: {
    file: "terminos-restaurantes.md",
    title: "Términos para Restaurantes",
    route: "/legal/restaurantes",
    kind: "TERMS_RESTAURANT",
  },
  autorizacion: {
    file: "autorizacion-tratamiento-datos.md",
    title: "Autorización para el Tratamiento de Datos Personales",
    route: "/legal/autorizacion",
    kind: "DATA_PROCESSING_AUTH",
  },
  geolocalizacion: {
    file: "consentimiento-geolocalizacion.md",
    title: "Autorización de Geolocalización",
    route: "/legal/geolocalizacion",
    kind: "GEOLOCATION_CONSENT",
  },
  verificacion: {
    title: "Tratamiento de documentos de verificación",
    route: "/legal/verificacion",
    kind: "DOCUMENT_PROCESSING",
  },
  contacto: {
    title: "Autorización de contacto por pedido",
    route: "/legal/contacto",
    kind: "ORDER_CONTACT_NOTICE",
  },
} as const satisfies Record<
  string,
  { file?: string; title: string; route: string; kind: PublicLegalKind }
>;

export type LegalDocSlug = keyof typeof LEGAL_DOC_MAP;

export type LegalDocumentMetadata = {
  versionLabel: string;
  draftDate: string | null;
  effectiveDateRaw: string | null;
  effectiveDateIsPending: boolean;
};

export function extractLegalDocumentMetadata(markdown: string): LegalDocumentMetadata {
  const headerLines = markdown.replace(/\r\n/g, "\n").split("\n").slice(0, 12).join("\n");

  const versionMatch = /(Versión\s+[^·\n]+)/i.exec(headerLines);
  const versionLabel = versionMatch?.[1]?.trim() || "Versión en borrador";

  const draftDateMatch = /Fecha del borrador:\s*([^·\n]+)/i.exec(headerLines);
  const draftDate = draftDateMatch?.[1]?.trim() || null;

  const effectiveMatch = /Entrada en vigencia:\s*([^·\n]+)/i.exec(headerLines);
  const effectiveDateRaw = effectiveMatch?.[1]?.trim() || null;

  const effectiveDateIsPending =
    effectiveDateRaw === null ||
    /\[[^\]]+\]/.test(effectiveDateRaw) ||
    /pendiente/i.test(effectiveDateRaw);

  return {
    versionLabel,
    draftDate,
    effectiveDateRaw,
    effectiveDateIsPending,
  };
}

export type LegalInlineToken =
  | { type: "text"; value: string }
  | { type: "bold"; value: string }
  | { type: "code"; value: string }
  | { type: "link"; label: string; href: string }
  | { type: "pending"; value: string };

const INLINE_TOKEN_PATTERN = /(\*\*[^*]+\*\*|\[[^\]]+\]\([^)]+\)|`[^`]+`|\[[^[\]\n]{1,120}\])/g;

export function tokenizeLegalInline(text: string): LegalInlineToken[] {
  const tokens: LegalInlineToken[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  INLINE_TOKEN_PATTERN.lastIndex = 0;

  while ((match = INLINE_TOKEN_PATTERN.exec(text)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ type: "text", value: text.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ type: "bold", value: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ type: "code", value: raw.slice(1, -1) });
    } else if (raw.startsWith("[")) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(raw);
      if (linkMatch) {
        tokens.push({
          type: "link",
          label: linkMatch[1] ?? "",
          href: linkMatch[2] ?? "",
        });
      } else {
        tokens.push({ type: "pending", value: raw });
      }
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < text.length) {
    tokens.push({ type: "text", value: text.slice(lastIndex) });
  }
  return tokens;
}

export function resolveLegalDocsDir(): string {
  const candidates = [
    resolve(process.cwd(), "../../docs/legal"),
    resolve(process.cwd(), "docs/legal"),
    resolve(process.cwd(), "../docs/legal"),
  ];
  for (const dir of candidates) {
    if (existsSync(dir)) {
      return dir;
    }
  }
  throw new Error("No se encontró el directorio docs/legal");
}

/**
 * Fase 2: sin documento publicado, las páginas públicas muestran el borrador de docs/legal con su
 * aviso de borrador. Devuelve null si el tipo no tiene borrador en el repositorio.
 */
export function readLegalDraft(slug: LegalDocSlug): string | null {
  if (!("file" in LEGAL_DOC_MAP[slug])) return null;
  try {
    return readLegalMarkdown(slug);
  } catch {
    return null;
  }
}

export function readLegalMarkdown(slug: LegalDocSlug): string {
  const meta = LEGAL_DOC_MAP[slug];
  if (!("file" in meta)) throw new Error("No hay copia histórica para este tipo");
  const filePath = resolve(resolveLegalDocsDir(), meta.file);
  return readFileSync(filePath, "utf8");
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "blockquote"; lines: string[] }
  | { type: "list"; ordered: boolean; items: string[] }
  | { type: "table"; headers: string[]; rows: string[][] }
  | { type: "hr" }
  | { type: "paragraph"; text: string };

export function parseMarkdownBlocks(markdown: string): MarkdownBlock[] {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const rawLine = lines[i] ?? "";
    const trimmed = rawLine.trim();

    if (trimmed === "") {
      i += 1;
      continue;
    }

    if (/^---+$/.test(trimmed)) {
      blocks.push({ type: "hr" });
      i += 1;
      continue;
    }

    const headingMatch = /^(#{1,4})\s+(.+)$/.exec(trimmed);
    if (headingMatch !== null) {
      const level = headingMatch[1]?.length as 1 | 2 | 3 | 4;
      blocks.push({ type: "heading", level, text: headingMatch[2] ?? "" });
      i += 1;
      continue;
    }

    if (trimmed.startsWith(">")) {
      const quoteLines: string[] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith(">")) {
        quoteLines.push((lines[i] ?? "").trim().replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push({ type: "blockquote", lines: quoteLines });
      continue;
    }

    if (
      trimmed.startsWith("|") &&
      i + 1 < lines.length &&
      /^\|[\s:-]+\|/.test((lines[i + 1] ?? "").trim())
    ) {
      const splitRow = (row: string): string[] =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = splitRow(trimmed);
      i += 2; // skip header + separator
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").trim().startsWith("|")) {
        rows.push(splitRow(lines[i] ?? ""));
        i += 1;
      }
      blocks.push({ type: "table", headers, rows });
      continue;
    }

    if (/^[-*]\s+/.test(trimmed) || /^\d+\.\s+/.test(trimmed)) {
      const ordered = /^\d+\.\s+/.test(trimmed);
      const items: string[] = [];
      while (
        i < lines.length &&
        (ordered
          ? /^\d+\.\s+/.test((lines[i] ?? "").trim())
          : /^[-*]\s+/.test((lines[i] ?? "").trim()))
      ) {
        items.push((lines[i] ?? "").trim().replace(ordered ? /^\d+\.\s+/ : /^[-*]\s+/, ""));
        i += 1;
      }
      blocks.push({ type: "list", ordered, items });
      continue;
    }

    const paraLines: string[] = [];
    while (i < lines.length) {
      const current = (lines[i] ?? "").trim();
      if (
        current === "" ||
        /^#{1,4}\s+/.test(current) ||
        current.startsWith(">") ||
        /^---+$/.test(current) ||
        /^[-*]\s+/.test(current) ||
        /^\d+\.\s+/.test(current) ||
        current.startsWith("|")
      ) {
        break;
      }
      paraLines.push(current);
      i += 1;
    }
    if (paraLines.length === 0) {
      paraLines.push(trimmed);
      i += 1;
    }
    blocks.push({ type: "paragraph", text: paraLines.join(" ") });
  }

  return blocks;
}
