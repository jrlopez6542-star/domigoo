import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { copyFile, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import http from "node:http";
import https from "node:https";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";

const exe = path.resolve(process.argv[2] ?? "/usr/bin/caddy");
const source = path.dirname(fileURLToPath(import.meta.url));
const temp = await mkdtemp(path.join(tmpdir(), "domigoo-caddy-"));
let caddy,
  logs = "";
const listen = (s) =>
  new Promise((done, fail) => {
    s.once("error", fail);
    s.listen(0, "127.0.0.1", () => done(s.address().port));
  });
const upstream = http.createServer(async (req, res) => {
  let len = 0;
  try {
    for await (const chunk of req) len += chunk.length;
  } catch {
    return;
  }
  res.setHeader("Content-Type", "application/json");
  res.setHeader(
    "Set-Cookie",
    "fixture_session=outbound-cookie-secret; Path=/; Secure; HttpOnly; SameSite=Lax",
  );
  res.end(JSON.stringify({ headers: req.headers, len }));
});
try {
  const up = await listen(upstream),
    probe = http.createServer(),
    port = await listen(probe);
  await new Promise((r) => probe.close(r));
  for (const f of ["EdgeCommon.caddy", "EdgeRuntimeLog.caddy", "Caddyfile.public.example"])
    await copyFile(path.join(source, f), path.join(temp, f));
  const conf = (await readFile(path.join(source, "Caddyfile.lab"), "utf8"))
    .replace("\tadmin off", "\tadmin off\n\tdefault_bind 127.0.0.1")
    .replaceAll(":8443", ":" + port);
  await writeFile(path.join(temp, "Caddyfile.lab"), conf);
  const env = {
    PATH: process.env.PATH,
    HOME: temp,
    XDG_DATA_HOME: path.join(temp, "data"),
    XDG_CONFIG_HOME: path.join(temp, "config"),
    DOMIGOO_EDGE_UPSTREAM: "127.0.0.1:" + up,
    DOMIGOO_PUBLIC_HOST: "domigoo-inactive-example.duckdns.org",
  };
  for (const f of ["Caddyfile.lab", "Caddyfile.public.example"])
    execFileSync(exe, ["validate", "--config", path.join(temp, f), "--adapter", "caddyfile"], {
      cwd: temp,
      env,
      stdio: "pipe",
    });
  caddy = spawn(
    exe,
    ["run", "--config", path.join(temp, "Caddyfile.lab"), "--adapter", "caddyfile"],
    { cwd: temp, env, stdio: ["ignore", "pipe", "pipe"] },
  );
  for (const s of [caddy.stdout, caddy.stderr])
    s.on("data", (x) => {
      logs += x;
    });
  const ca = path.join(temp, "data/caddy/pki/authorities/local/root.crt");
  const query = (d) =>
    new Promise((done, fail) => {
      const request = https.request(
        {
          hostname: "127.0.0.1",
          port,
          ca: d.ca,
          method: d.method ?? "GET",
          path: d.path,
          headers: d.headers,
        },
        (res) => {
          let body = "";
          res.on("data", (x) => {
            body += x;
          });
          res.on("end", () => done({ status: res.statusCode, headers: res.headers, body }));
        },
      );
      request.setTimeout(10000, () => request.destroy(new Error("timeout TLS")));
      request.on("error", fail);
      request.end(d.body);
    });
  let cert, result;
  for (let i = 0; i < 40; i++) {
    try {
      cert = await readFile(ca);
      result = await query({ path: "/", ca: cert });
      break;
    } catch {
      if (caddy.exitCode !== null || i === 39) throw new Error("Caddy no abrió el borde loopback");
      await sleep(250);
    }
  }
  assert.equal(result.status, 200);
  const sample = await query({
    path: "/tracking/fixture-tracking-token?secret=query-marker",
    ca: cert,
    headers: {
      "X-Forwarded-For": "192.0.2.40",
      "X-Forwarded-Proto": "http",
      "X-Forwarded-Host": "wrong.invalid",
      Forwarded: "for=192.0.2.41",
      "X-Domigoo-Client-IP": "192.0.2.42",
      "X-Domigoo-Proxy-Secret": "proxy-marker",
      Cookie: "session=inbound-cookie-marker",
      Authorization: "Bearer authorization-marker",
    },
  });
  const h = JSON.parse(sample.body).headers;
  assert.equal(h["x-forwarded-for"], "127.0.0.1");
  assert.equal(h["x-forwarded-proto"], "https");
  assert.equal(h["x-forwarded-host"], "127.0.0.1:" + port);
  for (const field of ["forwarded", "x-real-ip", "x-domigoo-client-ip", "x-domigoo-proxy-secret"])
    assert.equal(h[field], undefined);
  assert.equal(h.cookie, "session=inbound-cookie-marker");
  assert.match(sample.headers["set-cookie"][0], /Secure; HttpOnly/);
  for (const uri of [
    "/admin",
    "/administracion",
    "/api/legal/catalog",
    "/api/proxy/admin/x",
    "/api/proxy/internal/x",
    "/v1/internal/cron",
    "/tick",
    "/maintenance",
    "/openapi.json",
    "/.env.local",
  ])
    assert.equal((await query({ path: uri, ca: cert })).status, 404, uri);
  const oversized = Buffer.alloc(20 * 1024 * 1024 + 1);
  assert.equal(
    (
      await query({
        path: "/api/proxy/auth/login",
        ca: cert,
        method: "POST",
        headers: { "Content-Length": oversized.length },
        body: oversized,
      })
    ).status,
    413,
  );
  await sleep(250);
  for (const marker of [
    "inbound-cookie-marker",
    "outbound-cookie-secret",
    "authorization-marker",
    "fixture-tracking-token",
    "query-marker",
    "proxy-marker",
    "192.0.2.40",
  ])
    assert.ok(!logs.includes(marker), marker);
  assert.match(logs, /http\.log\.access/);
  console.log(
    "OK Caddy: TLS verificado; rutas privadas; IP y origen normalizados; cookies; cuerpo limitado y logs sin secretos.",
  );
} catch (e) {
  console.error(e.stderr?.toString() ?? e.message);
  process.exitCode = 1;
} finally {
  if (caddy?.exitCode === null) {
    const ended = new Promise((r) => caddy.once("exit", r));
    caddy.kill("SIGTERM");
    await ended;
  }
  await new Promise((r) => upstream.close(r));
  await rm(temp, { recursive: true, force: true });
}
