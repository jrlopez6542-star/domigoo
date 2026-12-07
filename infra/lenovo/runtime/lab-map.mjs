// Only imported by the isolated offline lab web service. All routes except one
// hardcoded fixture use the runtime's original fetch implementation.
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";

const fixture = "https://fixture.public.blob.vercel-storage.com/tocancipa.pmtiles";
// Por defecto, el extracto histórico del laboratorio. Otro archivo (p. ej. el generado con
// scripts/maps/build-tocancipa-pmtiles-osm.sh) exige declarar su sha256 y tamaño exactos.
const sha256 =
  process.env["DOMIGOO_LAB_MAP_SHA256"] ??
  "7b1aeb7cbbafc78d177c54bd55e1b66e099a03af180cad7468eda2e724da9daf";
const bytes = Number(process.env["DOMIGOO_LAB_MAP_BYTES"] ?? 1_971_106);
if (!/^[0-9a-f]{64}$/.test(sha256) || !Number.isSafeInteger(bytes) || bytes <= 0) {
  throw new Error("DOMIGOO: DOMIGOO_LAB_MAP_SHA256 o DOMIGOO_LAB_MAP_BYTES inválidos");
}
const body = await readFile(new URL("./tocancipa.pmtiles", import.meta.url));
if (body.length !== bytes || createHash("sha256").update(body).digest("hex") !== sha256) {
  throw new Error("DOMIGOO: archivo cartográfico de laboratorio ausente o corrupto");
}

const upstream = globalThis.fetch.bind(globalThis);
globalThis.fetch = async function localFixtureFetch(input, init) {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url;
  if (url !== fixture) return upstream(input, init);
  if ((init?.method ?? input?.method ?? "GET") !== "GET")
    return new Response(null, { status: 405 });
  const headers = new Headers(init?.headers ?? input?.headers);
  const match = /^bytes=(\d{1,10})-(\d{1,10})$/.exec(headers.get("range") ?? "");
  const first = Number(match?.[1]);
  const last = Number(match?.[2]);
  if (!match || last < first || last - first + 1 > 1_048_576)
    return new Response(null, { status: 400 });
  if (first >= body.length)
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${body.length}` },
    });
  const end = Math.min(last, body.length - 1);
  return new Response(body.subarray(first, end + 1), {
    status: 206,
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(end - first + 1),
      "Content-Range": `bytes ${first}-${end}/${body.length}`,
      ETag: `"${sha256}"`,
    },
  });
};
