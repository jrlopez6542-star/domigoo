import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import http from "node:http";
import { test } from "node:test";
import { loopbackOrigin, peakModel, runLoad } from "./public-load.mjs";
import { assertComposeLab } from "./docker-local.mjs";
import { instrumentedSource } from "./scenario-fixture.mjs";

async function loopback(handler, use) {
  const server = http.createServer(handler);
  try {
    await new Promise((resolve, reject) => {
      server.on("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    return await use(`http://127.0.0.1:${server.address().port}`);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

test("solo permite HTTP y socket IPv4 loopback exacto", () => {
  for (const url of [
    "https://127.0.0.1:18102",
    "http://localhost:18102",
    "http://127.1:18102",
    "http://169.254.169.254:18102",
    "http://127.0.0.1:18102/a",
    "http://127.0.0.1:18102/#x",
    "http://foo@127.0.0.1:18102",
    "http://127.0.0.1.ejemplo:18102",
  ]) {
    assert.throws(() => loopbackOrigin(url));
  }
  assert.equal(loopbackOrigin("http://127.0.0.1:18102"), 18102);
});
test("atestigua el web del Compose, red interna y PostGIS no publicado", () => {
  const networks = {
    "domigoo-lab_lab": {
      Internal: true,
      Labels: { "com.docker.compose.project": "domigoo-lab", "com.docker.compose.network": "lab" },
    },
    "domigoo-lab_lab-worker": {
      Internal: true,
      Labels: {
        "com.docker.compose.project": "domigoo-lab",
        "com.docker.compose.network": "lab-worker",
      },
    },
  };
  networks["domigoo-lab_lab-ingress"] = {
    Internal: false,
    Labels: {
      "com.docker.compose.project": "domigoo-lab",
      "com.docker.compose.network": "lab-ingress",
    },
  };
  const ids = {
    web: "aaaaaaaaaaaa",
    api: "bbbbbbbbbbbb",
    db: "cccccccccccc",
    admin: "dddddddddddd",
    worker: "eeeeeeeeeeee",
    gateway: "ffffffffffff",
  };
  const bind = {
    [ids.web]: { "8080/tcp": null },
    [ids.api]: { "8080/tcp": null },
    [ids.db]: { "5432/tcp": null },
    [ids.admin]: { "8080/tcp": null },
    [ids.worker]: {},
    [ids.gateway]: {
      "18101/tcp": [{ HostIp: "127.0.0.1", HostPort: "18101" }],
      "18102/tcp": [{ HostIp: "127.0.0.1", HostPort: "18102" }],
      "18103/tcp": [{ HostIp: "127.0.0.1", HostPort: "18103" }],
    },
  };
  const membership = {
    [ids.db]: { "domigoo-lab_lab": {}, "domigoo-lab_lab-worker": {} },
    [ids.worker]: { "domigoo-lab_lab-worker": {} },
    [ids.gateway]: { "domigoo-lab_lab": {}, "domigoo-lab_lab-ingress": {} },
  };
  const inspect = (args) => {
    assert.ok(!args.join(" ").includes(".Config.Env"));
    if (args[0] === "context")
      return args[1] === "show" ? "desktop-linux" : "unix:///var/run/docker.sock";
    if (args[0] === "network") return JSON.stringify(networks[args[2]]);
    if (args[0] === "ps") return ids[args[4].split("=").at(-1)];
    if (args[2].includes(".Ports")) return JSON.stringify(bind[args.at(-1)]);
    return JSON.stringify(membership[args.at(-1)] ?? { "domigoo-lab_lab": {} });
  };
  assert.doesNotThrow(() => assertComposeLab(18102, inspect, {}));
  assert.throws(() => assertComposeLab(18103, inspect, {}), /puerto web/);
  assert.throws(
    () => assertComposeLab(18102, inspect, { DOCKER_HOST: "ssh://remoto.invalid" }),
    /no es local/,
  );
  const gatewayWeb = bind[ids.gateway]["18102/tcp"][0];
  gatewayWeb.HostIp = "0.0.0.0";
  assert.throws(() => assertComposeLab(18102, inspect, {}), /tres puertos loopback/);
  gatewayWeb.HostIp = "127.0.0.1";
  bind[ids.web]["8080/tcp"] = [{ HostIp: "127.0.0.1", HostPort: "18102" }];
  assert.throws(() => assertComposeLab(18102, inspect, {}), /Solo el gateway/);
  bind[ids.web]["8080/tcp"] = null;
  networks["domigoo-lab_lab-worker"].Internal = false;
  assert.throws(() => assertComposeLab(18102, inspect, {}), /red interna/);
});
test("la fórmula conserva las tasas diferenciadas, crece y queda limitada", () => {
  const models = [30, 100, 300].map(peakModel);
  assert.equal(models[0].peakRps.gps, 0.563);
  assert.equal(models[1].peakRps.tracking, 0.75);
  assert.equal(models[2].peakRps.rubbish, undefined);
  assert.ok(models[0].peakAllHttpHops < models[1].peakAllHttpHops);
  assert.ok(models[1].peakAllHttpHops < models[2].peakAllHttpHops);
  assert.ok(models.every(({ probeRps }) => probeRps <= 5));
  assert.throws(() => peakModel(1000));
});
test("corre los tres perfiles contra un mock etiquetado y solo usa GET", async () => {
  const paths = [];
  await loopback(
    (req, res) => {
      paths.push(req.url);
      assert.equal(req.method, "GET");
      assert.equal(req.headers.cookie, undefined);
      if (req.url === "/api/proxy/public/restaurants") {
        res.writeHead(200, { "Content-Type": "application/json" }).end('{"items":[]}');
      } else {
        res
          .writeHead(200, { "Content-Type": "text/html" })
          .end("<h1>DOMIGOO Laboratorio Lenovo</h1>");
      }
    },
    async (webOrigin) => {
      const results = [];
      for (const orders of [30, 100, 300])
        results.push(await runLoad({ orders, webOrigin, seconds: 1, mock: true }));
      assert.ok(
        results.every(({ kind, acceptance }) => kind.includes("mock") && acceptance.passed),
      );
      assert.equal(paths.filter((path) => path === "/api/proxy/public/restaurants").length, 3);
    },
  );
});
test("las redirecciones nunca se siguen, no se acepta servidor sin etiqueta", async () => {
  let touched = 0;
  await loopback(
    (req, res) => {
      touched += 1;
      res.end();
    },
    async (origin) => {
      await loopback(
        (req, res) => {
          res.writeHead(302, { Location: `${origin}/canary` }).end();
        },
        async (webOrigin) => {
          await assert.rejects(
            runLoad({ orders: 30, webOrigin, seconds: 1, mock: true }),
            /Preflight rechazado/,
          );
        },
      );
      await loopback(
        (req, res) => {
          res
            .writeHead(200, { "Content-Type": "text/html" })
            .end("DOMIGOO (no es el laboratorio Lenovo)");
        },
        async (webOrigin) => {
          await assert.rejects(
            runLoad({ orders: 30, webOrigin, seconds: 1, mock: true }),
            /not_domigoo_html/,
          );
        },
      );
    },
  );
  assert.equal(touched, 0);
});
test("genera la instrumentación de M40 sin cambiar la prueba de origen", () => {
  const file = new URL("../../../apps/api/test/flujo-completo.e2e-spec.ts", import.meta.url);
  const source = readFileSync(file, "utf8");
  for (const [orders, count] of [
    [30, 8],
    [100, 16],
    [300, 32],
  ]) {
    const copy = instrumentedSource(source, orders);
    assert.match(copy, new RegExp("offset < " + count + ";"));
    assert.match(copy, /listen\(0, "127.0.0.1"\)/);
    assert.match(copy, /DOMIGOO_LENOVO_LOAD/);
    assert.match(copy, /PICKED_UP/);
  }
  assert.throws(() => instrumentedSource("versión sin ancla", 30));
  assert.doesNotMatch(source, /DOMIGOO_LENOVO_LOAD/);
});
