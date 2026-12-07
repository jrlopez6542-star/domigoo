import { NextResponse, type NextRequest } from "next/server";
import canonicalManifest from "../../../../../../../docs/legal/v1.0/manifest.json" with { type: "json" };
import { getAdminServerConfig } from "../../../../lib/env";
import {
  LEGAL_ACCESS_LABEL,
  LEGAL_KIND_LABEL,
  type CurrentLegalVersion,
  type HistoryLegalVersion,
  type LegalCatalog,
} from "../../../../lib/legal-catalog";
import { SESSION_COOKIE } from "../../../../lib/session-constants";

export const dynamic = "force-dynamic";

const PRIVATE_HEADERS = {
  "Cache-Control": "private, no-store",
  Vary: "Cookie, Authorization",
  "X-Content-Type-Options": "nosniff",
};

function response(body: LegalCatalog | { message: string }, status = 200) {
  return NextResponse.json(body, { status, headers: PRIVATE_HEADERS });
}

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function projectPackage(): LegalCatalog["package"] | null {
  const manifest = record(canonicalManifest);
  const documents: unknown = manifest?.["documents"];
  if (
    manifest?.["packageVersion"] !== "1.0" ||
    manifest["status"] !== "NO_VIGENTE" ||
    manifest["effectiveFrom"] !== null ||
    !Array.isArray(documents)
  ) {
    return null;
  }
  const seen = new Set<string>();
  const projected: LegalCatalog["package"]["documents"] = [];
  for (const doc of documents) {
    const source = record(doc);
    const code = source?.["code"];
    const title = source?.["title"];
    const access = source?.["access"];
    if (
      typeof code !== "string" ||
      !/^LEG-0(?:0[1-9]|10)$/.test(code) ||
      seen.has(code) ||
      typeof title !== "string" ||
      title.trim().length === 0 ||
      title.length > 140 ||
      typeof access !== "string" ||
      !Object.hasOwn(LEGAL_ACCESS_LABEL, access) ||
      (code === "LEG-009" || code === "LEG-010") !== (access === "INTERNO")
    ) {
      return null;
    }
    seen.add(code);
    projected.push({ code, title, access: access as keyof typeof LEGAL_ACCESS_LABEL });
  }
  return projected.length === 10
    ? { version: "1.0", status: "NO_VIGENTE", documents: projected }
    : null;
}

function projectCurrent(value: unknown): LegalCatalog["current"] {
  const documents = record(value)?.["documents"];
  if (!Array.isArray(documents) || documents.length > Object.keys(LEGAL_KIND_LABEL).length) {
    return { state: "UNAVAILABLE" };
  }
  const seen = new Set<string>();
  const projected: CurrentLegalVersion[] = [];
  for (const doc of documents) {
    const source = record(doc);
    const kind = source?.["kind"];
    const version = source?.["version"];
    if (
      typeof kind !== "string" ||
      !Object.hasOwn(LEGAL_KIND_LABEL, kind) ||
      seen.has(kind) ||
      typeof version !== "string" ||
      !/^[A-Za-z0-9._-]{1,20}$/.test(version)
    ) {
      return { state: "UNAVAILABLE" };
    }
    seen.add(kind);
    projected.push({ kind: kind as keyof typeof LEGAL_KIND_LABEL, version });
  }
  return { state: "AVAILABLE", documents: projected };
}

function projectHistory(value: unknown): LegalCatalog["history"] {
  const payload = record(value);
  const documents = payload?.["documents"];
  const truncated = payload?.["truncated"];
  if (!Array.isArray(documents) || documents.length > 100 || typeof truncated !== "boolean") {
    return { state: "UNAVAILABLE" };
  }
  const projected: HistoryLegalVersion[] = [];
  for (const doc of documents) {
    const source = record(doc);
    const kind = source?.["kind"];
    const version = source?.["version"];
    const status = source?.["status"];
    const effectiveFrom = source?.["effectiveFrom"];
    const current = source?.["current"];
    if (
      typeof kind !== "string" ||
      !Object.hasOwn(LEGAL_KIND_LABEL, kind) ||
      typeof version !== "string" ||
      !/^[A-Za-z0-9._-]{1,20}$/.test(version) ||
      (status !== "DRAFT" && status !== "PUBLISHED" && status !== "RETIRED") ||
      (effectiveFrom !== null &&
        (typeof effectiveFrom !== "string" ||
          !/^\d{4}-\d{2}-\d{2}T/.test(effectiveFrom) ||
          !Number.isFinite(Date.parse(effectiveFrom)))) ||
      typeof current !== "boolean" ||
      (current && (status !== "PUBLISHED" || effectiveFrom === null))
    ) {
      return { state: "UNAVAILABLE" };
    }
    projected.push({
      kind: kind as keyof typeof LEGAL_KIND_LABEL,
      version,
      status,
      effectiveFrom,
      current,
    });
  }
  return { state: "AVAILABLE", documents: projected, truncated };
}

async function parseJson(upstream: Response): Promise<unknown> {
  return upstream.json().catch(() => null);
}

/** Solo lectura: autoriza en API antes de devolver cualquier dato del paquete o base. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const session = request.cookies.get(SESSION_COOKIE)?.value;
  const authorization = request.headers.get("authorization");
  if (!session && !authorization?.trim()) {
    return response({ message: "Inicia sesión para consultar los documentos legales." }, 401);
  }
  const { upstream } = getAdminServerConfig();
  if (!upstream.ok) {
    return response({ message: "No se pudo verificar la sesión administrativa." }, 503);
  }
  const transportHeaders = new Headers(upstream.headers);
  const proxySecret = process.env["PROXY_SHARED_SECRET"]?.trim();
  if (proxySecret) transportHeaders.set("x-domigoo-proxy-secret", proxySecret);
  const identityHeaders = new Headers(transportHeaders);
  if (session) identityHeaders.set("cookie", `${SESSION_COOKIE}=${encodeURIComponent(session)}`);
  if (authorization) identityHeaders.set("authorization", authorization);
  const read = (path: string, headers: Headers) =>
    fetch(`${upstream.apiBaseUrl}${path}`, {
      method: "GET",
      headers,
      cache: "no-store",
      redirect: "error",
    });
  try {
    const identity = await read("/v1/admin/me", identityHeaders);
    if (identity.status === 401) {
      return response({ message: "Tu sesión administrativa expiró. Inicia sesión de nuevo." }, 401);
    }
    if (identity.status === 403 || identity.status === 404) {
      return response({ message: "No tienes acceso al catálogo legal." }, 403);
    }
    if (!identity.ok) return response({ message: "No se pudo verificar la sesión." }, 502);
    const profile = record(await parseJson(identity));
    if (profile?.["role"] !== "SUPERADMIN" || profile["mustChangePassword"] === true) {
      return response({ message: "No tienes acceso al catálogo legal." }, 403);
    }
  } catch {
    return response({ message: "No se pudo verificar la sesión." }, 502);
  }

  const pkg = projectPackage();
  if (pkg === null) return response({ message: "No se pudo comprobar el paquete legal." }, 503);
  const [current, history] = await Promise.all([
    read("/v1/legal-documents/current", transportHeaders)
      .then(async (r): Promise<LegalCatalog["current"]> =>
        r.ok ? projectCurrent(await parseJson(r)) : { state: "UNAVAILABLE" },
      )
      .catch((): LegalCatalog["current"] => ({ state: "UNAVAILABLE" })),
    read("/v1/admin/legal-documents/history", identityHeaders)
      .then(async (r): Promise<LegalCatalog["history"]> =>
        r.ok ? projectHistory(await parseJson(r)) : { state: "UNAVAILABLE" },
      )
      .catch((): LegalCatalog["history"] => ({ state: "UNAVAILABLE" })),
  ]);
  return response({ package: pkg, current, history });
}
