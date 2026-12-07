import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";

const canonicalDir = new URL("../docs/legal/v1.0/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", canonicalDir), "utf8"));
const codes = Array.from({ length: 10 }, (_, i) => "LEG-" + String(i + 1).padStart(3, "0"));
const filenames = [...codes.map((code) => code + ".md"), "manifest.json"];
const [repositoryFiles, webPublic, adminPublic] = await Promise.all([
  readdir(canonicalDir),
  readdir(new URL("../apps/web/public/", import.meta.url), { recursive: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  }),
  readdir(new URL("../apps/admin/public/", import.meta.url), { recursive: true }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  }),
]);
assert.deepEqual(repositoryFiles.sort(), filenames.sort());
assert.equal(manifest.packageVersion, "1.0");
assert.equal(manifest.status, "NO_VIGENTE");
assert.equal(manifest.effectiveFrom, null);
assert.match(manifest.sourceZipSha256, /^[a-f0-9]{64}$/);
assert.deepEqual(
  manifest.documents.map(({ code }) => code),
  codes,
);
const privateCodes = new Set(["LEG-009", "LEG-010"]);
const seenKinds = new Set();
for (const document of manifest.documents) {
  assert.equal(document.file, document.code + ".md");
  assert.equal(document.access === "INTERNO", privateCodes.has(document.code));
  if (document.access === "INTERNO") assert.deepEqual(document.futureKindCandidates, []);
  for (const kind of document.futureKindCandidates) {
    assert.equal(seenKinds.has(kind), false, kind);
    seenKinds.add(kind);
  }
  const body = await readFile(new URL(document.file, canonicalDir));
  assert.equal(createHash("sha256").update(body).digest("hex"), document.sha256, document.code);
  assert.match(body.toString("utf8"), /No vigente públicamente/);
  for (const name of [...webPublic, ...adminPublic]) {
    assert.equal(name.toUpperCase().includes(document.file.toUpperCase()), false, name);
  }
}
console.log(
  "Paquete 1.0: diez fuentes íntegras, sin vigencia ni Markdown canónico en activos públicos.",
);
