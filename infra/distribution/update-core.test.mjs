import { test } from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, verify, createHash } from "node:crypto";
import { runUpdate, TemporaryTransportError } from "../../apps/movil/src/updates/update-core.ts";

const keys = generateKeyPairSync("ed25519");
const digest = (v) => createHash("sha256").update(v).digest("hex");
const code = 18,
  now = Date.parse("2026-12-04T00:00:00.000Z");
const hash = digest("non-apk test bytes"),
  fingerprint = digest("synthetic cert");
const trust = {
  apkOrigin: "https://download.example.invalid",
  channel: "laboratorio",
  signerSha256: fingerprint,
  manifestKey: "local-test-pin",
  minimumVersionCode: 15,
  minimumSupportedInstalledVersionCode: 16,
};
const manifest = {
  schemaVersion: 1,
  packageName: "com.domigoo.movil",
  channel: trust.channel,
  versionName: "1.0.0",
  versionCode: code,
  issuedAt: new Date(now - 1000).toISOString(),
  expiresAt: new Date(now + 100000).toISOString(),
  apk: {
    url: trust.apkOrigin + "/apk/laboratorio/18/" + hash + ".apk",
    bytes: 18,
    sha256: hash,
    signerSha256: fingerprint,
  },
};
function encoded(m) {
  const p = Buffer.from(JSON.stringify(m));
  return JSON.stringify({
    payload: p.toString("base64url"),
    signature: sign(null, p, keys.privateKey).toString("base64url"),
  });
}
const args = { now: () => now };
function fixture(overrides = {}) {
  const events = [];
  const ports = {
    fetchEnvelope: async (limit) => {
      assert.equal(limit, 16384);
      return encoded(manifest);
    },
    verifySignature: async (pin, payload, sig) => {
      assert.equal(pin, trust.manifestKey);
      return verify(null, payload, keys.publicKey, sig);
    },
    download: async (req) => {
      events.push(["download", req]);
      return { handle: "private-fixture" };
    },
    inspectBytes: async () => ({ bytes: 18, sha256: hash }),
    inspectPackage: async () => ({
      signatureVerified: true,
      signerSha256: fingerprint,
      packageName: manifest.packageName,
      versionCode: code,
      versionName: "1.0.0",
    }),
    discard: async (key) => events.push(["discard", key]),
    confirmInstall: async (_, policy) => {
      events.push(["confirm", policy]);
      return true;
    },
    requestInstaller: async (handle) => events.push(["installer", handle]),
    ...overrides,
  };
  return { events, ports };
}
test("trusted manifest and file, optional confirmation precedes installer", async () => {
  const { events, ports } = fixture();
  assert.deepEqual(await runUpdate(16, trust, ports, args), {
    state: "installer-requested",
    policy: "optional",
  });
  assert.deepEqual(
    events.map((e) => e[0]),
    ["download", "confirm", "installer"],
  );
});
test("required user dismissal never opens installer and cleans staged file", async () => {
  const { events, ports } = fixture({
    confirmInstall: async (_, policy) => {
      assert.equal(policy, "required");
      return false;
    },
  });
  assert.deepEqual(await runUpdate(15, trust, ports, args), {
    state: "declined",
    policy: "required",
  });
  assert.deepEqual(
    events.map((e) => e[0]),
    ["download", "discard"],
  );
});
test("no target that satisfies required floor blocks; current optional version never downloads", async () => {
  const { events, ports } = fixture();
  assert.deepEqual(await runUpdate(18, trust, ports, args), {
    state: "current",
    policy: "optional",
  });
  assert.deepEqual(
    await runUpdate(17, { ...trust, minimumSupportedInstalledVersionCode: 19 }, ports, args),
    { state: "blocked", policy: "required" },
  );
  assert.equal(events.length, 0);
});
test("invalid signature, expired or untrusted URL never downloads", async () => {
  for (const overrides of [
    { verifySignature: async () => false },
    { fetchEnvelope: async () => encoded({ ...manifest, expiresAt: manifest.issuedAt }) },
    {
      fetchEnvelope: async () =>
        encoded({
          ...manifest,
          apk: { ...manifest.apk, url: "https://attacker.invalid/malware.apk" },
        }),
    },
  ]) {
    const { events, ports } = fixture(overrides);
    await assert.rejects(runUpdate(16, trust, ports, args));
    assert.equal(events.length, 0);
  }
});
test("failed Android signer or post-confirmation corruption cannot launch installer", async () => {
  for (const overrides of [
    { inspectPackage: async () => ({ signatureVerified: false, signerSha256: fingerprint }) },
    (() => {
      let checked = 0;
      return {
        inspectBytes: async () => ({ bytes: 18, sha256: checked++ ? digest("changed") : hash }),
      };
    })(),
  ]) {
    const { events, ports } = fixture(overrides);
    await assert.rejects(runUpdate(16, trust, ports, args));
    assert(!events.some((e) => e[0] === "installer"));
    assert.equal(events.at(-1)[0], "discard");
  }
});
test("retry uses the same immutable resume key; timeout aborts without overlapping retries", async () => {
  const partial = [];
  const { ports } = fixture({
    download: async (request) => {
      partial.push(request);
      if (partial.length === 1) throw new TemporaryTransportError("fixture interruption");
      return { handle: "private-fixture" };
    },
  });
  assert.equal((await runUpdate(16, trust, ports, args)).state, "installer-requested");
  assert.deepEqual(partial[0], partial[1]);
  assert.equal(partial[0].resume, true);
  let attempts = 0,
    aborts = 0;
  const stalled = fixture({
    download: async (_, signal) => {
      attempts++;
      return new Promise((_, reject) =>
        signal.addEventListener(
          "abort",
          () => {
            aborts++;
            reject(signal.reason);
          },
          { once: true },
        ),
      );
    },
  });
  await assert.rejects(
    runUpdate(16, trust, stalled.ports, { ...args, stepTimeoutMs: 25 }),
    /Tiempo agotado/,
  );
  assert.equal(attempts, 1);
  assert.equal(aborts, 1);
  assert.equal(stalled.events.length, 0);
});
test("explicit cancellation, failed confirmation and expired-at-confirmation never launch installer", async () => {
  const aborter = new AbortController();
  const cancelled = fixture({
    confirmInstall: async () => {
      aborter.abort();
      return true;
    },
  });
  await assert.rejects(
    runUpdate(16, trust, cancelled.ports, { ...args, signal: aborter.signal }),
    /Cancelado/,
  );
  assert(!cancelled.events.some((e) => e[0] === "installer"));
  let expired = false;
  const expiry = fixture({
    confirmInstall: async () => {
      expired = true;
      return true;
    },
  });
  await assert.rejects(
    runUpdate(16, trust, expiry.ports, { now: () => (expired ? now + 100001 : now) }),
    /vencido/,
  );
  assert(!expiry.events.some((e) => e[0] === "installer"));
});
