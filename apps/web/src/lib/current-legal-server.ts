import { createHash } from "node:crypto";
import { getWebServerConfig } from "@/lib/env";
import { readPublishedLegalDocument, type PublicLegalKind } from "./current-legal";

export async function fetchPublishedLegalDocument(kind: PublicLegalKind) {
  const { upstream } = getWebServerConfig();
  if (!upstream.ok) return null;
  try {
    const response = await fetch(`${upstream.apiBaseUrl}/v1/legal-documents/current/${kind}`, {
      headers: upstream.headers,
      cache: "no-store",
      redirect: "error",
    });
    if (!response.ok) return null;
    const doc = readPublishedLegalDocument(await response.json(), kind);
    if (
      doc === null ||
      createHash("sha256").update(doc.content, "utf8").digest("hex") !==
        doc.contentHash.toLowerCase()
    )
      return null;
    return doc;
  } catch {
    return null;
  }
}
