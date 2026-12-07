import { pathToFileURL } from "node:url";

export function buildAssetLinks({ packageName, sha256 }) {
  if (!/^[a-z][a-z0-9_]*(?:\.[a-z][a-z0-9_]*)+$/i.test(packageName ?? "")) {
    throw new TypeError("Indica el ID del paquete Android exacto.");
  }
  const digest = String(sha256 ?? "")
    .trim()
    .toUpperCase();
  const raw = /^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(digest)
    ? digest.replaceAll(":", "")
    : digest;
  if (!/^[0-9A-F]{64}$/.test(raw)) {
    throw new TypeError("Indica la huella SHA-256 exacta del certificado de firma.");
  }
  if (/^FAC61745DC0903786FB9EDE62A962B399F7348F0BB6F899B8332667591033B9C$/.test(raw)) {
    throw new TypeError("La firma de laboratorio no debe asociarse al sitio público.");
  }
  return [
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: packageName,
        sha256_cert_fingerprints: [raw.match(/../g).join(":")],
      },
    },
  ];
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  if (process.argv.length !== 4) {
    console.error("Uso: node scripts/assetlinks-tracking.mjs <paquete> <sha256-certificado>");
    process.exitCode = 1;
  } else {
    try {
      console.log(
        JSON.stringify(
          buildAssetLinks({ packageName: process.argv[2], sha256: process.argv[3] }),
          null,
          2,
        ),
      );
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
