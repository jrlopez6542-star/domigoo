import type { Request } from "express";
import { extractClientIp } from "../rate-limit/rate-limit.guard.js";

export type EvidenceMeta = { ip?: string; userAgent?: string };

/**
 * L4-B: IP y User-Agent para evidencias (declaración por pedido y autorización del WhatsApp
 * público). Usa la misma regla que el registro: solo confía en la IP reenviada por el proxy web si
 * trae el secreto compartido. Recorta a los tamaños de columna.
 */
export function evidenceMetaFromRequest(request: Request): EvidenceMeta {
  // Algunos dobles de prueba no traen cabeceras; en ese caso no hay evidencia de red que guardar.
  const headers: unknown = (request as { headers?: unknown }).headers;
  if (typeof headers !== "object" || headers === null) {
    return {};
  }
  const extracted = extractClientIp(request);
  const rawUa = request.headers["user-agent"];
  return {
    ...(extracted !== "unknown" ? { ip: extracted.slice(0, 45) } : {}),
    ...(typeof rawUa === "string" ? { userAgent: rawUa.slice(0, 255) } : {}),
  };
}
