const EMAIL_ADDRESS_PATTERN =
  /^[^\s@<>()[\]\\,;:"']+@[^\s@<>()[\]\\,;:"']+\.[^\s@<>()[\]\\,;:"']{2,}$/;
const HEADER_INJECTION_PATTERN = /[\r\n\0]/;
const DISPLAY_NAME_ADDRESS_PATTERN = /^([^<>]{1,100})<([^<>]+)>$/;
const IDEMPOTENCY_KEY_PATTERN = /^[A-Za-z0-9:._-]{4,128}$/;

export const MAX_TRANSACTIONAL_RECIPIENTS = 5;

export function validateEmailAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 254 || HEADER_INJECTION_PATTERN.test(trimmed)) {
    return null;
  }
  if (!EMAIL_ADDRESS_PATTERN.test(trimmed)) {
    return null;
  }
  const atIdx = trimmed.lastIndexOf("@");
  const local = trimmed.slice(0, atIdx);
  const domain = trimmed.slice(atIdx + 1);
  if (local.length === 0 || local.length > 64 || domain.length === 0 || domain.includes("..")) {
    return null;
  }
  return `${local}@${domain}`.toLowerCase();
}

export function validateSenderAddress(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 320 || HEADER_INJECTION_PATTERN.test(trimmed)) {
    return null;
  }
  const namedMatch = DISPLAY_NAME_ADDRESS_PATTERN.exec(trimmed);
  if (namedMatch !== null) {
    const displayName = (namedMatch[1] ?? "").trim();
    const email = validateEmailAddress(namedMatch[2] ?? "");
    if (displayName.length === 0 || email === null) {
      return null;
    }
    return `${displayName} <${email}>`;
  }
  return validateEmailAddress(trimmed);
}

export function normalizeRecipients(to: string | readonly string[]): string[] | null {
  const list = typeof to === "string" ? [to] : [...to];
  if (list.length === 0 || list.length > MAX_TRANSACTIONAL_RECIPIENTS) {
    return null;
  }
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const item of list) {
    if (typeof item !== "string") {
      return null;
    }
    const normalized = validateEmailAddress(item);
    if (normalized === null) {
      return null;
    }
    if (!seen.has(normalized)) {
      seen.add(normalized);
      unique.push(normalized);
    }
  }
  return unique;
}

export function validateIdempotencyKey(raw: string | undefined): string | null | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (!IDEMPOTENCY_KEY_PATTERN.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function validateSafeHttpsUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 2048 || /[\r\n\0\s]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function sanitizeHeaderText(value: string, maxLength: number): string {
  return value
    .replace(/[\r\n\0]+/g, " ")
    .trim()
    .slice(0, maxLength);
}

export function redactEmailAddress(email: string): string {
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) {
    return "***";
  }
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx + 1);
  const visible = local.length <= 2 ? local.slice(0, 1) : local.slice(0, 2);
  return `${visible}***@${domain}`;
}
