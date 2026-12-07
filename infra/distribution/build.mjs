import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { createHash, createPublicKey, verify } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const HASH = /^[a-f0-9]{64}$/;
const DATE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;
const VERSION = /^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/;
const MAX_BYTES = 300 * 1024 ** 2;
const MAX_LIFE = 90 * 86400_000;
const fail = (message) => {
  throw new Error(message);
};
function exactKeys(value, keys) {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}
function decode(value, max) {
  if (
    typeof value !== "string" ||
    value.length > Math.ceil((max * 4) / 3) ||
    !/^[A-Za-z0-9_-]+$/.test(value)
  )
    fail("Base64url inválido");
  const bytes = Buffer.from(value, "base64url");
  if (bytes.length > max || bytes.toString("base64url") !== value) fail("Base64url no canónico");
  return bytes;
}
function parseDate(value) {
  if (typeof value !== "string" || !DATE.test(value)) fail("Fecha inválida");
  const time = Date.parse(value);
  if (!Number.isFinite(time) || new Date(time).toISOString() !== value) fail("Fecha inválida");
  return time;
}
export function verifyManifest(envelope, trust, pem, now = Date.now()) {
  if (!exactKeys(envelope, ["payload", "signature"])) fail("Sobre inválido");
  if (
    !exactKeys(trust, [
      "packageName",
      "channel",
      "apkOrigin",
      "signerSha256",
      "minimumVersionCode",
    ]) ||
    trust.packageName !== "com.domigoo.movil" ||
    !["laboratorio", "estable"].includes(trust.channel) ||
    typeof trust.signerSha256 !== "string" ||
    !HASH.test(trust.signerSha256) ||
    !Number.isSafeInteger(trust.minimumVersionCode) ||
    trust.minimumVersionCode < 1
  )
    fail("Configuración de confianza inválida");
  if (!Number.isFinite(now)) fail("Reloj inválido");
  const origin = new URL(trust.apkOrigin);
  if (origin.protocol !== "https:" || origin.origin !== trust.apkOrigin || origin.port)
    fail("Origen HTTPS inválido");
  const payload = decode(envelope.payload, 8192);
  const signature = decode(envelope.signature, 64);
  const key = createPublicKey(pem);
  if (
    key.asymmetricKeyType !== "ed25519" ||
    signature.length !== 64 ||
    !verify(null, payload, key, signature)
  )
    fail("Firma de manifiesto inválida");
  const json = new TextDecoder("utf-8", { fatal: true }).decode(payload);
  const m = JSON.parse(json);
  // Require compact JSON as emitted by JSON.stringify. Reject duplicate keys and alternate encodings.
  if (
    JSON.stringify(m) !== json ||
    !exactKeys(m, [
      "schemaVersion",
      "packageName",
      "channel",
      "versionName",
      "versionCode",
      "issuedAt",
      "expiresAt",
      "apk",
    ]) ||
    m.schemaVersion !== 1 ||
    m.packageName !== trust.packageName ||
    m.channel !== trust.channel ||
    typeof m.versionName !== "string" ||
    m.versionName.length > 40 ||
    !VERSION.test(m.versionName) ||
    !Number.isSafeInteger(m.versionCode) ||
    m.versionCode < trust.minimumVersionCode ||
    m.versionCode > 2_100_000_000 ||
    !exactKeys(m.apk, ["url", "bytes", "sha256", "signerSha256"]) ||
    typeof m.apk.url !== "string" ||
    m.apk.signerSha256 !== trust.signerSha256 ||
    typeof m.apk.sha256 !== "string" ||
    !HASH.test(m.apk.sha256) ||
    !Number.isSafeInteger(m.apk.bytes) ||
    m.apk.bytes < 1 ||
    m.apk.bytes > MAX_BYTES
  )
    fail("Manifiesto fuera del contrato");
  const issued = parseDate(m.issuedAt);
  const expires = parseDate(m.expiresAt);
  if (issued > now || expires <= now || expires - issued > MAX_LIFE)
    fail("Manifiesto fuera de vigencia");
  const expected =
    origin.origin + "/apk/" + m.channel + "/" + m.versionCode + "/" + m.apk.sha256 + ".apk";
  if (m.apk.url !== expected) fail("URL no autorizada o no inmutable");
  return Object.freeze({ ...m, apk: Object.freeze(m.apk) });
}

export async function checkArtifact(file, manifest) {
  const info = await stat(file);
  if (!info.isFile() || info.size !== manifest.apk.bytes) fail("Tamaño APK no coincide");
  let length = 0;
  const hash = createHash("sha256");
  for await (const part of createReadStream(file)) {
    length += part.length;
    if (length > manifest.apk.bytes) fail("Tamaño APK no coincide");
    hash.update(part);
  }
  if (length !== manifest.apk.bytes || hash.digest("hex") !== manifest.apk.sha256)
    fail("SHA-256 o tamaño APK no coincide");
}

// Fixed text and manifest fields constrained by verifyManifest; escape again at the rendering boundary.
const esc = (s) =>
  String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
export function renderDownloadPage(m) {
  return `<!doctype html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><meta name="referrer" content="no-referrer">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Descargar DOMIGOO para Android</title>
<style>body{font:1.1rem system-ui;margin:clamp(1rem,6vw,4rem) auto;padding:0 1rem;max-width:42rem;color:#132627;background:#f4f8f8}h1{line-height:1.1}a{display:inline-block;background:#145548;color:#fff;padding:.75rem 1.25rem;border-radius:.5rem}code{overflow-wrap:anywhere}small{display:block;margin:.6rem 0}</style></head>
<body><main><h1>DOMIGOO para Android</h1>
<p>Canal <strong>${esc(m.channel)}</strong>. Versión ${esc(m.versionName)} (código ${m.versionCode}).</p>
<p><a href="${esc(m.apk.url)}" rel="noreferrer">Descargar APK</a></p>
<small>Tamaño: ${new Intl.NumberFormat("es-CO").format(m.apk.bytes)} bytes.</small>
<small>SHA-256: <code>${esc(m.apk.sha256)}</code></small>
<p>Manifiesto válido hasta ${esc(m.expiresAt)}. Si la fecha ya pasó, no uses este enlace: busca la versión vigente.</p>
<p>Android valida la firma al instalar; si ves una alerta inesperada o una firma distinta a tu versión instalada, detente y contacta a DOMIGOO. No desinstales una versión existente para forzar una actualización.</p>
</main></body></html>\n`;
}

async function boundedText(file, maximum) {
  const info = await stat(file);
  if (!info.isFile() || info.size > maximum) fail("Archivo de configuración demasiado grande");
  const value = await readFile(file);
  if (value.length > maximum) fail("Archivo de configuración demasiado grande");
  return new TextDecoder("utf-8", { fatal: true }).decode(value);
}
const run = promisify(execFile);
export async function verifyAndroidArtifact(file, manifest, sdkBuildTools) {
  if (!sdkBuildTools) fail("Se requiere la ruta de Android SDK Build Tools");
  const apk = resolve(file);
  const opts = { windowsHide: true, timeout: 45_000, maxBuffer: 524288, encoding: "utf8" };
  const { stdout: sign } = await run(
    "java",
    [
      "-jar",
      resolve(sdkBuildTools, "lib", "apksigner.jar"),
      "verify",
      "--verbose",
      "--print-certs",
      apk,
    ],
    opts,
  );
  const fingerprints = Array.from(
    sign.matchAll(/^Signer #\d+ certificate SHA-256 digest: ([a-f0-9]{64})\s*$/gim),
    ([, hash]) => hash.toLowerCase(),
  );
  if (
    fingerprints.length !== 1 ||
    fingerprints[0] !== manifest.apk.signerSha256 ||
    !/^Verified using v(?:2|3) scheme .*: true\s*$/m.test(sign)
  )
    fail("Firma APK no coincide o no se verificó con esquema v2/v3");
  const aapt = resolve(sdkBuildTools, process.platform === "win32" ? "aapt.exe" : "aapt");
  const { stdout: badging } = await run(aapt, ["dump", "badging", apk], opts);
  const pkg = /^package: name='([^']+)' versionCode='([0-9]+)' versionName='([^']+)'/m.exec(
    badging,
  );
  if (
    !pkg ||
    pkg[1] !== manifest.packageName ||
    pkg[2] !== String(manifest.versionCode) ||
    pkg[3] !== manifest.versionName
  )
    fail("Identidad o versión APK no coincide");
}

export async function buildDownloadPage(
  [manifestFile, publicKeyFile, trustFile, apkFile, outputDir, sdkBuildTools],
  attest = verifyAndroidArtifact,
) {
  if (![manifestFile, publicKeyFile, trustFile, apkFile, outputDir].every(Boolean))
    fail(
      "Uso: node build.mjs <manifest.json> <clave-publica.pem> <trust.json> <apk> <directorio-nuevo> <sdk-build-tools>",
    );
  const trust = JSON.parse(await boundedText(trustFile, 4096));
  const envelope = JSON.parse(await boundedText(manifestFile, 16384));
  const publicKey = await boundedText(publicKeyFile, 4096);
  const m = verifyManifest(envelope, trust, publicKey);
  await checkArtifact(apkFile, m);
  await attest(apkFile, m, sdkBuildTools);
  await checkArtifact(apkFile, m);
  const dir = resolve(outputDir);
  await mkdir(dir); // Do not reuse stale output or overwrite existing files.
  await writeFile(resolve(dir, "index.html"), renderDownloadPage(m), { flag: "wx" });
  return m;
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  buildDownloadPage(process.argv.slice(2))
    .then((m) => console.log("Página local generada: versión " + m.versionCode))
    .catch((e) => {
      console.error("No se pudo generar una página: " + e.message);
      process.exitCode = 1;
    });
}
