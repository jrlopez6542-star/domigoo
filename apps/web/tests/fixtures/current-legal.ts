import { createHash } from "node:crypto";

export function syntheticLegalDoc(kind: string, version = "2026-02") {
  const content = `# Documento sintético ${kind}\n\nSolo para pruebas locales.`;
  return {
    id: `synthetic-${kind.toLowerCase()}`,
    kind,
    version,
    content,
    effectiveFrom: "2026-01-01T00:00:00.000Z",
    contentHash: createHash("sha256").update(content).digest("hex"),
  };
}

export function syntheticLegalDocByRequest(url: string) {
  return syntheticLegalDoc(new URL(url).pathname.split("/").pop() ?? "");
}
