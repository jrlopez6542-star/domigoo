export const PASSWORD_CHANGE_REQUIRED_CODE = "PASSWORD_CHANGE_REQUIRED";
export const PASSWORD_CHANGE_REQUIRED_EVENT = "domigoo:password-change-required";

export class ProxyError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly body?: unknown;

  constructor(message: string, status: number, code?: string, body?: unknown) {
    super(message);
    this.name = "ProxyError";
    this.status = status;
    if (code !== undefined) {
      this.code = code;
    }
    if (body !== undefined) {
      this.body = body;
    }
  }
}

export function isPasswordChangeRequiredError(err: unknown): boolean {
  return (
    err instanceof ProxyError && err.status === 403 && err.code === PASSWORD_CHANGE_REQUIRED_CODE
  );
}

export async function callProxy<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { message: text };
    }
  }
  if (!res.ok) {
    const msg =
      typeof parsed === "object" &&
      parsed !== null &&
      "message" in parsed &&
      typeof parsed.message === "string"
        ? (parsed as { message: string }).message
        : `Error ${String(res.status)}`;
    const code =
      typeof parsed === "object" &&
      parsed !== null &&
      "code" in parsed &&
      typeof parsed.code === "string"
        ? (parsed as { code: string }).code
        : undefined;
    if (
      res.status === 403 &&
      code === PASSWORD_CHANGE_REQUIRED_CODE &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent(PASSWORD_CHANGE_REQUIRED_EVENT));
    }
    throw new ProxyError(msg, res.status, code, parsed);
  }
  return parsed as T;
}

export function extractTrackingToken(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) {
    return "";
  }
  const match = /\/tracking\/([^/?#]+)/i.exec(trimmed);
  if (match && match[1]) {
    return decodeURIComponent(match[1]);
  }
  return trimmed;
}
