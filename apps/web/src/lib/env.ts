export type PreviewApiMissingVar = "PREVIEW_API_BASE_URL" | "VERCEL_AUTOMATION_BYPASS_SECRET";

export type UpstreamApiConfigResult =
  | {
      ok: true;
      mode: "preview" | "production" | "local";
      apiBaseUrl: string;
      headers: Record<string, string>;
    }
  | {
      ok: false;
      mode: "preview";
      status: 503;
      code: "PREVIEW_API_MISCONFIGURED";
      message: string;
      missing: PreviewApiMissingVar[];
    };

function normalizeHttpUrl(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || /[\r\n\t\s]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return trimmed.replace(/\/+$/, "");
  } catch {
    return null;
  }
}

function normalizeBypassSecret(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) {
    return null;
  }
  return trimmed;
}

export function resolveWebUpstreamApiConfig(
  env: Record<string, string | undefined> = process.env,
): UpstreamApiConfigResult {
  const vercelEnv = (env["VERCEL_ENV"] ?? "").trim().toLowerCase();
  if (vercelEnv === "preview") {
    const previewApiBaseUrl = normalizeHttpUrl(env["PREVIEW_API_BASE_URL"]);
    const bypassSecret = normalizeBypassSecret(env["VERCEL_AUTOMATION_BYPASS_SECRET"]);
    const missing: PreviewApiMissingVar[] = [];
    if (previewApiBaseUrl === null) {
      missing.push("PREVIEW_API_BASE_URL");
    }
    if (bypassSecret === null) {
      missing.push("VERCEL_AUTOMATION_BYPASS_SECRET");
    }
    if (missing.length > 0 || previewApiBaseUrl === null || bypassSecret === null) {
      return {
        ok: false,
        mode: "preview",
        status: 503,
        code: "PREVIEW_API_MISCONFIGURED",
        message:
          "El entorno Preview no está configurado correctamente para conectarse con la API de Preview.",
        missing,
      };
    }
    return {
      ok: true,
      mode: "preview",
      apiBaseUrl: previewApiBaseUrl,
      headers: {
        "x-vercel-protection-bypass": bypassSecret,
      },
    };
  }

  const apiBaseUrl = (env["API_BASE_URL"]?.trim() || "http://127.0.0.1:3001").replace(/\/+$/, "");
  return {
    ok: true,
    mode: vercelEnv === "production" ? "production" : "local",
    apiBaseUrl,
    headers: {},
  };
}

export function getWebServerConfig(env: Record<string, string | undefined> = process.env): {
  appName: string;
  apiBaseUrl: string;
  adminAppUrl: string;
  upstream: UpstreamApiConfigResult;
} {
  const appName = env["APP_NAME"]?.trim() || "DOMIGOO";
  const upstream = resolveWebUpstreamApiConfig(env);
  const apiBaseUrl = upstream.ok
    ? upstream.apiBaseUrl
    : (env["API_BASE_URL"]?.trim() || "http://127.0.0.1:3001").replace(/\/+$/, "");
  const adminAppUrl = (env["ADMIN_APP_URL"]?.trim() || "https://domigoo-admin.vercel.app").replace(
    /\/+$/,
    "",
  );
  return { appName, apiBaseUrl, adminAppUrl, upstream };
}
