// React Native 0.79's built-in URL omits origin, username and pathname.
import { URL } from "whatwg-url-without-unicode";

type PublicEndpoint = { env: string | undefined; isDev: boolean };

function resolveEndpoint({ env, isDev }: PublicEndpoint, devFallback: string): string | null {
  const value = env?.trim();
  if (!value) return isDev ? devFallback : null;
  if (!/^https?:\/\//i.test(value) || /[\s\\]/.test(value)) return null;
  try {
    const url = new URL(value);
    if (
      (url.protocol !== "https:" && !(isDev && url.protocol === "http:")) ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      !/^\/*$/.test(url.pathname)
    ) {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

export function resolveApiBaseUrl(input: PublicEndpoint): string | null {
  return resolveEndpoint(input, "http://127.0.0.1:3001");
}

export function resolveWebBaseUrl(input: PublicEndpoint): string | null {
  return resolveEndpoint(input, "http://localhost:3000");
}

export function trackingLink(input: string, base: string): string | null {
  let token = input.trim();
  if (!/^[A-Za-z0-9_-]{1,128}$/.test(token)) {
    if (!/^https?:\/\//i.test(token) || /[\s\\]/.test(token)) return null;
    try {
      const url = new URL(token);
      if (url.origin !== new URL(base).origin || url.username || url.password) return null;
      const match = /^\/tracking\/([^/]+)\/?$/.exec(url.pathname);
      token = match?.[1] ? decodeURIComponent(match[1]) : "";
    } catch {
      return null;
    }
  }
  return /^[A-Za-z0-9_-]{1,128}$/.test(token)
    ? `${base}/tracking/${encodeURIComponent(token)}`
    : null;
}
