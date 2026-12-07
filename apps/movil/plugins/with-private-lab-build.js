import fs from "node:fs";
import path from "node:path";
import plugins from "expo/config-plugins.js";

// Compilaciones privadas de laboratorio (Lenovo). Sin variables no cambia nada: la APK normal sigue
// con com.domigoo.movil, la versión de app.json y solo las CA del sistema.
//
// - DOMIGOO_ANDROID_PACKAGE + DOMIGOO_ANDROID_VERSION_CODE + DOMIGOO_VERSION_NAME: identidad del piloto
//   privado (p. ej. para actualizar sin desinstalar una prueba ya instalada).
// - DOMIGOO_LAB_CA_FILE: certificado raíz (solo el certificado, nunca la clave) de la CA local del
//   laboratorio. Se confía únicamente para los hosts privados de EXPO_PUBLIC_API_URL y
//   EXPO_PUBLIC_WEB_URL; el resto del tráfico usa las CA del sistema y el texto plano sigue prohibido.
const PACKAGE = /^com\.domigoo\.movil(?:\.[a-z][a-z0-9]{0,30}){0,2}$/;
const VERSION_NAME = /^\d{1,3}\.\d{1,3}\.\d{1,3}$/;
const CA_RESOURCE = "domigoo_lab_ca";

function privateLabHost(value) {
  let url;
  try {
    url = new URL((value ?? "").trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:") return null;
  const host = url.hostname.toLowerCase();
  if (host === "localhost" || host === "10.0.2.2") return host;
  const ip = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!ip) return null;
  const [a, b] = [Number(ip[1]), Number(ip[2])];
  const isPrivate =
    a === 10 || a === 127 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
  return isPrivate ? host : null;
}

export function privateIdentity(env) {
  const pkg = env.DOMIGOO_ANDROID_PACKAGE?.trim();
  const code = env.DOMIGOO_ANDROID_VERSION_CODE?.trim();
  const name = env.DOMIGOO_VERSION_NAME?.trim();
  if (!pkg && !code && !name) return null;
  if (!pkg || !PACKAGE.test(pkg))
    throw new Error("DOMIGOO_ANDROID_PACKAGE debe ser com.domigoo.movil[.sufijo]");
  if (!code || !/^\d{1,9}$/.test(code) || Number(code) < 1) {
    throw new Error("DOMIGOO_ANDROID_VERSION_CODE debe ser un entero positivo");
  }
  if (!name || !VERSION_NAME.test(name))
    throw new Error("DOMIGOO_VERSION_NAME debe ser mayor.menor.parche");
  return { package: pkg, versionCode: Number(code), versionName: name };
}

export function labTrust(env, readFile = (file) => fs.readFileSync(file, "utf8")) {
  const file = env.DOMIGOO_LAB_CA_FILE?.trim();
  if (!file) return null;
  const pem = readFile(file);
  const blocks =
    pem.match(/-----BEGIN CERTIFICATE-----[A-Za-z0-9+/=\s]+-----END CERTIFICATE-----/g) ?? [];
  if (blocks.length !== 1 || /PRIVATE KEY/.test(pem)) {
    throw new Error("DOMIGOO_LAB_CA_FILE debe contener exactamente un certificado y ninguna clave");
  }
  const hosts = [];
  for (const key of ["EXPO_PUBLIC_API_URL", "EXPO_PUBLIC_WEB_URL"]) {
    if (!env[key]) continue;
    const host = privateLabHost(env[key]);
    if (!host)
      throw new Error(`${key} debe ser HTTPS a un host privado para usar la CA de laboratorio`);
    if (!hosts.includes(host)) hosts.push(host);
  }
  if (hosts.length === 0)
    throw new Error("La CA de laboratorio exige EXPO_PUBLIC_API_URL HTTPS privada");
  return { pem: `${blocks[0].trim()}\n`, hosts };
}

export function networkSecurityConfig(hosts) {
  const domains = hosts
    .map((host) => `      <domain includeSubdomains="false">${host}</domain>`)
    .join("\n");
  return `<?xml version="1.0" encoding="utf-8"?>
<!-- Generado por with-private-lab-build: solo compilaciones privadas de laboratorio. -->
<network-security-config>
  <base-config cleartextTrafficPermitted="false">
    <trust-anchors>
      <certificates src="system" />
    </trust-anchors>
  </base-config>
  <domain-config cleartextTrafficPermitted="false">
${domains}
    <trust-anchors>
      <certificates src="@raw/${CA_RESOURCE}" />
    </trust-anchors>
  </domain-config>
</network-security-config>
`;
}

const withPrivateLabBuild = (config) => {
  const identity = privateIdentity(process.env);
  if (identity) {
    config.android = {
      ...config.android,
      package: identity.package,
      versionCode: identity.versionCode,
    };
    config.version = identity.versionName;
  }
  const trust = labTrust(process.env);
  if (!trust) return config;
  config = plugins.withDangerousMod(config, [
    "android",
    (current) => {
      const res = path.join(current.modRequest.platformProjectRoot, "app", "src", "main", "res");
      fs.mkdirSync(path.join(res, "raw"), { recursive: true });
      fs.mkdirSync(path.join(res, "xml"), { recursive: true });
      fs.writeFileSync(path.join(res, "raw", `${CA_RESOURCE}.pem`), trust.pem);
      fs.writeFileSync(
        path.join(res, "xml", "network_security_config.xml"),
        networkSecurityConfig(trust.hosts),
      );
      return current;
    },
  ]);
  return plugins.withAndroidManifest(config, (current) => {
    const app = plugins.AndroidConfig.Manifest.getMainApplicationOrThrow(current.modResults);
    app.$["android:networkSecurityConfig"] = "@xml/network_security_config";
    return current;
  });
};

export default withPrivateLabBuild;
export { withPrivateLabBuild as "module.exports" };
