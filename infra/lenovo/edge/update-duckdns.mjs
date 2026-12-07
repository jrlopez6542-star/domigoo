import { readFile } from "node:fs/promises";
import { isIPv4 } from "node:net";
const ordinaryPublicIpv4 = (ip) => {
  if (!isIPv4(ip)) return false;
  const [a, b, c] = ip.split(".").map(Number);
  return !(
    a === 0 ||
    a === 10 ||
    a === 127 ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)))) ||
    (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
    (a === 203 && b === 0 && c === 113)
  );
};
async function main(env, argv) {
  if (argv.length > 1 || (argv[0] && !["--dry-run", "--apply"].includes(argv[0])))
    throw new Error();
  const name = env.DOMIGOO_DUCKDNS_SUBDOMAIN ?? "";
  const ip = env.DOMIGOO_DUCKDNS_IPV4 ?? "";
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name) || (ip && !ordinaryPublicIpv4(ip)))
    throw new Error();
  if (argv[0] !== "--apply") {
    console.log(`Modo simulación: ${name}.duckdns.org. Sin lectura de credenciales ni conexión.`);
    return;
  }
  // This updater is NOT called by Compose. The owner must separately authorize DNS writes.
  if (env.DOMIGOO_DDNS_APPROVAL !== "AUTORIZADO_DDNS_PUBLICO" || !env.DOMIGOO_DUCKDNS_TOKEN_FILE)
    throw new Error();
  const token = (await readFile(env.DOMIGOO_DUCKDNS_TOKEN_FILE, "utf8")).trim();
  if (!/^[a-zA-Z0-9-]{16,128}$/.test(token)) throw new Error();
  const url = new URL("https://www.duckdns.org/update");
  url.search = new URLSearchParams({ domains: name, token, ip }).toString();
  const res = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(8000) });
  if (!res.ok || (await res.text()).trim() !== "OK") throw new Error();
  console.log(`DuckDNS confirmó el registro ${name}.duckdns.org.`);
}
try {
  await main(process.env, process.argv.slice(2));
} catch {
  console.error(
    "DuckDNS: configuración, permiso o respuesta no válidos. No se muestran credenciales.",
  );
  process.exitCode = 1;
}
