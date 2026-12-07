import { NextResponse, type NextRequest } from "next/server";
import { parseSystemStatus } from "../../../../lib/admin-system-status";
import { getAdminServerConfig } from "../../../../lib/env";

const ALLOWED_EXACT_ROUTES = new Set([
  "auth/me",
  "auth/login",
  "auth/logout",
  "admin/me",
  "admin/stats",
]);

const ALLOWED_PREFIXES = [
  "admin/verification-cases",
  "admin/declarations",
  "admin/data-subject-requests",
  "data-subject-requests",
];

// Cancelación administrativa: solo consulta y cancelación de un pedido concreto (no el resto de admin/orders).
const ADMIN_ORDER_ROUTE = /^admin\/orders\/[A-Za-z0-9_-]{1,64}(\/cancel)?$/;
const ADMIN_ORDER_LOOKUP_ROUTE = /^admin\/orders\/[A-Za-z0-9_-]{1,64}$/;
const ADMIN_ORDER_CANCEL_ROUTE = /^admin\/orders\/[A-Za-z0-9_-]{1,64}\/cancel$/;

// ORDEN 054: bandeja de revisión de restaurantes — solo listado GET y acciones POST activate/return.
const ADMIN_RESTAURANTS_LIST_ROUTE = "admin/restaurants";
const ADMIN_RESTAURANT_ACTION_ROUTE =
  /^admin\/restaurants\/[A-Za-z0-9_-]{1,64}\/(activate|return)$/;

// ORDEN 055: cambio propio de contraseña y restablecimiento por SUPERADMIN — solo POST.
const ADMIN_POST_ONLY_EXACT_ROUTES = new Set([
  "auth/change-password",
  "admin/users/reset-password",
]);

type AdminOrderProjection = "lookup" | "cancel";

/**
 * H1: la consulta y la cancelación de un pedido en el panel solo necesitan id, referencia y estado.
 * La API devuelve la proyección operativa completa (incluye datos personales del cliente), así que el
 * proxy filtra en el servidor con lista blanca y nunca reenvía el cuerpo original al navegador.
 */
function adminOrderProjectionFor(method: string, joined: string): AdminOrderProjection | null {
  if (method === "GET" && ADMIN_ORDER_LOOKUP_ROUTE.test(joined)) {
    return "lookup";
  }
  if (method === "POST" && ADMIN_ORDER_CANCEL_ROUTE.test(joined)) {
    return "cancel";
  }
  return null;
}

function readStringField(source: Record<string, unknown>, key: string): string | null {
  const value = source[key];
  return typeof value === "string" && value.length > 0 && value.length <= 128 ? value : null;
}

function projectAdminOrderBody(
  projection: AdminOrderProjection,
  status: number,
  responseText: string,
): { status: number; body: Record<string, string> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(responseText);
  } catch {
    parsed = null;
  }
  const source =
    typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  if (status < 200 || status >= 300) {
    const message = typeof source["message"] === "string" ? source["message"].slice(0, 300) : null;
    return {
      status,
      body: { message: message ?? "No se pudo completar la operación sobre el pedido" },
    };
  }
  const id = readStringField(source, "id");
  const orderStatus = readStringField(source, "status");
  if (projection === "lookup") {
    const referenceCode = readStringField(source, "referenceCode");
    if (id === null || orderStatus === null || referenceCode === null) {
      return { status: 502, body: { message: "Respuesta inesperada del servicio de API" } };
    }
    return { status, body: { id, referenceCode, status: orderStatus } };
  }
  if (id === null || orderStatus === null) {
    return { status: 502, body: { message: "Respuesta inesperada del servicio de API" } };
  }
  return { status, body: { id, status: orderStatus } };
}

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

function isAllowedAdminProxyPath(segments: string[], method: string): boolean {
  if (segments.length === 0) {
    return false;
  }
  if (segments.some(hasUnsafeSegment)) {
    return false;
  }
  const joined = segments.join("/");
  if (joined === "admin/system-status") {
    return method === "GET";
  }
  if (ALLOWED_EXACT_ROUTES.has(joined)) {
    return true;
  }
  if (ADMIN_POST_ONLY_EXACT_ROUTES.has(joined)) {
    return method === "POST";
  }
  if (joined === ADMIN_RESTAURANTS_LIST_ROUTE) {
    return method === "GET";
  }
  if (ADMIN_RESTAURANT_ACTION_ROUTE.test(joined)) {
    return method === "POST";
  }
  if (ADMIN_ORDER_ROUTE.test(joined)) {
    // Solo GET admin/orders/:id y POST admin/orders/:id/cancel; cualquier otro método se rechaza.
    return adminOrderProjectionFor(method, joined) !== null;
  }
  return ALLOWED_PREFIXES.some((prefix) => joined === prefix || joined.startsWith(`${prefix}/`));
}

async function forward(
  request: NextRequest,
  context: { params: Promise<{ path: string[] }> },
): Promise<NextResponse> {
  const { path } = await context.params;
  if (!isAllowedAdminProxyPath(path, request.method)) {
    return NextResponse.json({ message: "Not Found" }, { status: 404 });
  }
  const { upstream: upstreamConfig } = getAdminServerConfig();
  if (!upstreamConfig.ok) {
    console.error(
      `[domigoo-admin-proxy] Configuración de Preview API incompleta o inválida (${upstreamConfig.missing.join(", ")}).`,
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
  const body = hasBody ? await request.text() : undefined;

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
      { status: 502 },
    );
  }

  const responseText = await upstream.text();
  if (path.join("/") === "admin/system-status") {
    const headers = { "cache-control": "no-store" };
    if (!upstream.ok) {
      const status = upstream.status === 401 || upstream.status === 403 ? upstream.status : 502;
      return NextResponse.json(
        { message: "Estado del sistema no confirmado" },
        { status, headers },
      );
    }
    let projected = null;
    try {
      projected = parseSystemStatus(JSON.parse(responseText));
    } catch {
      // No reenviar el texto original ni detalles de errores al navegador.
    }
    return projected
      ? NextResponse.json(projected, { headers })
      : NextResponse.json(
          { message: "Estado del sistema no confirmado" },
          { status: 502, headers },
        );
  }
  const projection = adminOrderProjectionFor(request.method, path.join("/"));
  if (projection !== null) {
    const projected = projectAdminOrderBody(projection, upstream.status, responseText);
    return NextResponse.json(projected.body, {
      status: projected.status,
      headers: { "cache-control": "no-store" },
    });
  }
  const isNullBodyStatus =
    upstream.status === 204 || upstream.status === 205 || upstream.status === 304;
  const response = new NextResponse(isNullBodyStatus ? null : responseText, {
    status: upstream.status,
    headers: {
      ...(!isNullBodyStatus
        ? {
            "content-type":
              upstream.headers.get("content-type") ?? "application/json; charset=utf-8",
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
