import { NextResponse, type NextRequest } from "next/server";
import { isPublicLegalKind } from "../../../../lib/current-legal";
import { getWebServerConfig } from "../../../../lib/env";

const ALLOWED_EXACT_ROUTES = new Set([
  "auth/me",
  "auth/login",
  "auth/register",
  "auth/logout",
  "auth/change-password",
  "branches/mine",
  "restaurants",
  "tariffs/quote",
]);

const ALLOWED_PREFIXES = ["consents", "couriers", "offers/", "orders", "tracking/"];

// Formas exactas con un solo segmento de id (ORDEN 020): alta del restaurante desde la web.
const ALLOWED_ID_ROUTES: ReadonlyArray<{ collection: string; action: string; method: string }> = [
  { collection: "branches", action: "hours", method: "PUT" },
  { collection: "branches", action: "couriers", method: "GET" },
  { collection: "branches", action: "activate", method: "POST" },
  { collection: "restaurants", action: "submit", method: "POST" },
  { collection: "restaurants", action: "site", method: "GET" },
];

const ID_SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;

function hasUnsafeSegment(segment: string): boolean {
  let decoded: string;
  try {
    decoded = decodeURIComponent(segment);
  } catch {
    return true;
  }
  return (
    segment === "." ||
    segment === ".." ||
    segment.includes("/") ||
    segment.includes("\\") ||
    decoded === "." ||
    decoded === ".." ||
    decoded.includes("/") ||
    decoded.includes("\\")
  );
}

function isAllowedWebProxyPath(segments: string[], method: string): boolean {
  if (segments.length === 0) {
    return false;
  }
  if (segments.some(hasUnsafeSegment)) {
    return false;
  }
  const joined = segments.join("/");
  if (joined === "legal-documents/current") return method === "GET";
  if (joined === "legal-documents/acceptance") return method === "GET" || method === "POST";
  if (segments.length === 3 && segments[0] === "legal-documents" && segments[1] === "current") {
    return method === "GET" && isPublicLegalKind(segments[2] ?? "");
  }
  if (joined === "public/restaurants") {
    return method === "GET";
  }
  if (ALLOWED_EXACT_ROUTES.has(joined)) {
    return true;
  }
  if (segments.length === 3) {
    const [collection, id, action] = segments as [string, string, string];
    if (
      ALLOWED_ID_ROUTES.some(
        (route) =>
          route.collection === collection && route.action === action && route.method === method,
      )
    ) {
      return ID_SEGMENT.test(id);
    }
  }
  // Forma exacta con dos segmentos de id (ORDEN 029): WhatsApp público por sucursal.
  if (segments.length === 5) {
    const [collection, restaurantId, subcollection, branchId, action] = segments as [
      string,
      string,
      string,
      string,
      string,
    ];
    if (
      method === "PATCH" &&
      collection === "restaurants" &&
      subcollection === "branches" &&
      action === "public-phone"
    ) {
      return ID_SEGMENT.test(restaurantId) && ID_SEGMENT.test(branchId);
    }
  }
  return ALLOWED_PREFIXES.some(
    (prefix) =>
      joined === prefix || joined.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`),
  );
}

async function forward(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  if (!isAllowedWebProxyPath(path, request.method.toUpperCase())) {
    return NextResponse.json({ message: "Not Found" }, { status: 404 });
  }
  const { upstream: upstreamConfig } = getWebServerConfig();
  if (!upstreamConfig.ok) {
    console.error(
      `[domigoo-web-proxy] Configuración de Preview API incompleta o inválida (${upstreamConfig.missing.join(", ")}).`,
    );
    return NextResponse.json(
      { code: upstreamConfig.code, message: upstreamConfig.message },
      { status: upstreamConfig.status, headers: { "cache-control": "no-store" } },
    );
  }
  const targetUrl = `${upstreamConfig.apiBaseUrl}/v1/${path.map(encodeURIComponent).join("/")}${request.nextUrl.search}`;

  const headers = new Headers();
  const contentType = request.headers.get("content-type");
  if (contentType) {
    headers.set("content-type", contentType);
  }
  const cookie = request.headers.get("cookie");
  if (cookie) {
    headers.set("cookie", cookie);
  }
  const authorization = request.headers.get("authorization");
  if (authorization) {
    headers.set("authorization", authorization);
  }
  const idempotencyKey = request.headers.get("idempotency-key");
  if (idempotencyKey) {
    headers.set("idempotency-key", idempotencyKey);
  }
  const clientIp = extractProxyClientIp(request);
  if (clientIp) {
    headers.set("x-domigoo-client-ip", clientIp);
  }
  const proxySecret = process.env["PROXY_SHARED_SECRET"]?.trim();
  if (proxySecret) {
    headers.set("x-domigoo-proxy-secret", proxySecret);
  }
  for (const [key, value] of Object.entries(upstreamConfig.headers)) {
    headers.set(key, value);
  }

  const hasBody = request.method !== "GET" && request.method !== "HEAD";
  const isBinaryRequest =
    contentType !== null &&
    /^(multipart\/|application\/octet-stream|application\/pdf|image\/)/i.test(contentType.trim());
  let body: ArrayBuffer | string | undefined;
  if (hasBody) {
    if (isBinaryRequest) {
      const bodyBuffer = await request.arrayBuffer();
      body = bodyBuffer.byteLength > 0 ? bodyBuffer : undefined;
    } else {
      body = await request.text();
    }
  }

  let upstream: Response;
  try {
    upstream = await fetch(targetUrl, {
      method: request.method,
      headers,
      ...(body !== undefined ? { body } : {}),
      cache: "no-store",
    });
  } catch {
    return NextResponse.json(
      { message: "No se pudo conectar con el servicio de API" },
      { status: 502, headers: { "cache-control": "no-store" } },
    );
  }

  const isNullBodyStatus =
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  const responseBody = isNullBodyStatus ? null : await upstream.arrayBuffer();
  const nosniff = upstream.headers.get("x-content-type-options");
  const response = new NextResponse(responseBody, {
    status: upstream.status,
    headers: {
      ...(!isNullBodyStatus
        ? {
            "content-type":
              upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
            ...(nosniff ? { "x-content-type-options": nosniff } : {}),
          }
        : {}),
      "cache-control": "no-store",
    },
  });

  const setCookies =
    typeof upstream.headers.getSetCookie === "function" ? upstream.headers.getSetCookie() : [];
  if (setCookies.length > 0) {
    for (const setCookie of setCookies) {
      response.headers.append("set-cookie", setCookie);
    }
  } else {
    const setCookie = upstream.headers.get("set-cookie");
    if (setCookie) {
      response.headers.append("set-cookie", setCookie);
    }
  }

  return response;
}

export const GET = forward;
export const POST = forward;
export const PATCH = forward;
export const PUT = forward;
export const DELETE = forward;

function extractProxyClientIp(request: NextRequest): string | undefined {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) {
      return first;
    }
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  return realIp || undefined;
}
