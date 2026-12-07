import { constants, createReadStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { buildDownloadPage } from "./build.mjs";

async function digest(path) {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest("hex");
}

export async function assembleOffline([manifest, key, trust, apk, destination, sdk], attest) {
  if (![manifest, key, trust, apk, destination, sdk].every(Boolean))
    throw Error(
      "Uso: node assemble.mjs <manifest.json> <clave-publica.pem> <trust.json> <apk> <directorio-padre-existente> <sdk-build-tools>",
    );
  const parent = resolve(destination);
  if (!(await stat(parent)).isDirectory()) throw Error("El directorio padre no es un directorio");
  const staged = await mkdtemp(join(parent, ".domigoo-stage-"));
  try {
    // Freeze the bytes before crypto and platform validation; never trust the source again.
    const copy = join(staged, "frozen.apk");
    const envelope = join(staged, "envelope.json");
    const original = await readFile(manifest);
    if (original.length > 16384) throw Error("Manifiesto demasiado grande");
    await Promise.all([
      copyFile(apk, copy, constants.COPYFILE_EXCL),
      writeFile(envelope, original, { flag: "wx" }),
    ]);
    const site = join(staged, "site");
    const validated = await buildDownloadPage([envelope, key, trust, copy, site, sdk], attest);
    const apkDir = join(site, "apk", validated.channel, String(validated.versionCode));
    await mkdir(apkDir, { recursive: true });
    const outputApk = join(apkDir, validated.apk.sha256 + ".apk");
    await rename(copy, outputApk);
    if ((await digest(outputApk)) !== validated.apk.sha256)
      throw Error("La APK preparada no coincide");
    await rename(envelope, join(site, "manifest.json"));
    // The unique versioned output is reserved with mkdir and never replaces an existing release.
    const name =
      "DOMIGOO-" +
      validated.channel +
      "-" +
      validated.versionCode +
      "-" +
      validated.apk.sha256.slice(0, 12);
    const out = join(parent, name);
    await mkdir(out);
    try {
      await rename(site, join(out, "site"));
    } catch (error) {
      // No recursive deletion in user-provided output; remove only our empty reservation.
      await rm(out, { recursive: false, force: false }).catch(() => {});
      throw error;
    }
    return {
      directory: out,
      versionCode: validated.versionCode,
      sha256: validated.apk.sha256,
      published: false,
    };
  } finally {
    // Only our newly created, unique staging directory.
    if (dirname(staged) === parent) await rm(staged, { recursive: true, force: true });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  assembleOffline(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error(
        "No se pudo preparar la versión local. Comprueba firma, identidad, huella y que la salida aún no exista.",
      );
      process.exitCode = 1;
    });
}
