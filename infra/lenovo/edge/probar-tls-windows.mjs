import https from "node:https";
import { readFileSync } from "node:fs";
const ca = readFileSync(process.argv[2]);
const host = "127.0.0.1";
async function probe(path, status, checkBody = false) {
  const r = await new Promise((ok, fail) => {
    const req = https.get(
      {
        hostname: host,
        servername: "localhost",
        port: 18443,
        path,
        ca,
        timeout: 8000,
        agent: false,
      },
      (res) => {
        let text = "";
        res.setEncoding("utf8");
        res.on("data", (s) => {
          text += s;
          if (text.length > 2_000_000) req.destroy(new Error("BODY_LIMIT"));
        });
        res.on("error", fail);
        res.on("end", () => ok({ status: res.statusCode, text }));
      },
    );
    req.on("timeout", () => req.destroy(new Error("TIMEOUT")));
    req.on("error", fail);
  });
  if (r.status !== status || (checkBody && !r.text.includes("DOMIGOO Laboratorio Lenovo")))
    throw new Error("UNEXPECTED_RESPONSE " + path + " status=" + r.status);
  return r.status;
}
try {
  const results = {
    web: await probe("/cliente/pedir", 200, true),
    directory: await probe("/api/proxy/public/restaurants", 200),
    blocked: {},
  };
  for (const p of ["/admin", "/api/legal/catalog", "/api/proxy/internal"])
    results.blocked[p] = await probe(p, 404);
  console.log(JSON.stringify(results));
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
