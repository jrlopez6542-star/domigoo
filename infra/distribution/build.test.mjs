import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign, createHash } from "node:crypto";
import { mkdtemp, rm, writeFile, readFile, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { verifyManifest, buildDownloadPage, renderDownloadPage } from "./build.mjs";

const keys = generateKeyPairSync("ed25519");
const publicKey = keys.publicKey.export({ type: "spki", format: "pem" });
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const artifact = Buffer.from("test bytes, NOT a native Android package");
const trust = {
  packageName: "com.domigoo.movil",
  channel: "laboratorio",
  apkOrigin: "https://download.example.invalid",
  signerSha256: sha("synthetic certificate"),
  minimumVersionCode: 18,
};
function manifest() {
  return {
    schemaVersion: 1,
    packageName: trust.packageName,
    channel: trust.channel,
    versionName: "1.0.0",
    versionCode: 18,
    issuedAt: new Date(Date.now() - 60000).toISOString(),
    expiresAt: new Date(Date.now() + 60000).toISOString(),
    apk: {
      url: trust.apkOrigin + "/apk/laboratorio/18/" + sha(artifact) + ".apk",
      bytes: artifact.length,
      sha256: sha(artifact),
      signerSha256: trust.signerSha256,
    },
  };
}
function envelope(value, key = keys.privateKey) {
  const data = Buffer.from(typeof value === "string" ? value : JSON.stringify(value));
  return {
    payload: data.toString("base64url"),
    signature: sign(null, data, key).toString("base64url"),
  };
}
test("valid signature + explicit trust and immutable asset path", () => {
  const m = manifest();
  assert.deepEqual(verifyManifest(envelope(m), trust, publicKey), m);
  assert(Object.isFrozen(verifyManifest(envelope(m), trust, publicKey).apk));
});
test("tampered manifest, invalid key, noncanonical base64 and duplicate JSON fail closed", () => {
  const m = manifest();
  const good = envelope(m);
  const tampered = envelope({ ...m, versionName: "2.0.0" });
  assert.throws(
    () =>
      verifyManifest({ payload: tampered.payload, signature: good.signature }, trust, publicKey),
    /Firma/,
  );
  assert.throws(
    () =>
      verifyManifest(
        good,
        trust,
        generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }),
      ),
    /Firma/,
  );
  assert.throws(
    () => verifyManifest({ ...good, payload: good.payload + "=" }, trust, publicKey),
    /Base64url/,
  );
  assert.throws(
    () =>
      verifyManifest(
        envelope(
          JSON.stringify(m).replace('"schemaVersion":1', '"schemaVersion":1,"schemaVersion":1'),
        ),
        trust,
        publicKey,
      ),
    /contrato/,
  );
});
test("expiry, future issuance, version rollback, wrong package/channel/certificate and HTML injection rejected", () => {
  for (const patch of [
    { expiresAt: new Date(Date.now() - 1).toISOString() },
    { issuedAt: new Date(Date.now() + 60000).toISOString() },
    { expiresAt: new Date(Date.now() + 91 * 86400000).toISOString() },
    { versionCode: 17 },
    { packageName: "com.fake" },
    { channel: "estable" },
    { versionName: "<svg>" },
  ])
    assert.throws(() => verifyManifest(envelope({ ...manifest(), ...patch }), trust, publicKey));
  const m = manifest();
  assert.throws(() =>
    verifyManifest(
      envelope({ ...m, apk: { ...m.apk, signerSha256: sha("other") } }),
      trust,
      publicKey,
    ),
  );
});
test("signed but nonallowlisted, malformed or mutable URLs rejected", () => {
  const m = manifest();
  for (const url of [
    "javascript:alert(1)",
    m.apk.url.replace("download.example.invalid", "evil.example.invalid"),
    m.apk.url + "?x=1",
    m.apk.url + "#x",
    m.apk.url.replace("https://", "https://user@"),
    m.apk.url.replace("/18/", "/17/"),
  ]) {
    assert.throws(
      () => verifyManifest(envelope({ ...m, apk: { ...m.apk, url } }), trust, publicKey),
      /URL/,
    );
  }
});
test("static page only emitted after verifying local bytes and SDK callback, never clobbers previous output", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "domigoo-dist-test-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const args = ["manifest.json", "public.pem", "trust.json", "fixture.apk", "out"].map((p) =>
    join(root, p),
  );
  const m = manifest();
  await Promise.all([
    writeFile(args[0], JSON.stringify(envelope(m))),
    writeFile(args[1], publicKey),
    writeFile(args[2], JSON.stringify(trust)),
    writeFile(args[3], Buffer.alloc(artifact.length)),
  ]);
  let calls = 0;
  const assertAttest = async (_, checked) => {
    calls++;
    assert.deepEqual(checked, m);
  };
  await assert.rejects(buildDownloadPage(args, assertAttest), /SHA-256/);
  assert.equal(calls, 0);
  await assert.rejects(stat(args[4]), { code: "ENOENT" });
  await writeFile(args[3], artifact);
  await assert.rejects(buildDownloadPage(args), /SDK/);
  await assert.rejects(
    buildDownloadPage(args, async () => {
      throw new Error("SDK rejects APK");
    }),
    /SDK rejects/,
  );
  assert.equal((await buildDownloadPage(args, assertAttest)).versionCode, m.versionCode);
  assert.equal(calls, 1);
  const html = await readFile(join(args[4], "index.html"), "utf8");
  assert.equal(html, renderDownloadPage(m));
  assert.match(html, /Content-Security-Policy/);
  assert(html.includes(m.apk.url));
  assert.doesNotMatch(html, /<script|PRIVATE KEY|http:\/\//);
  await assert.rejects(buildDownloadPage(args, assertAttest), { code: "EEXIST" });
});

import { assembleOffline } from "./assemble.mjs";
test("offline release layout carries the exact verified APK and manifest, no overwrites", async () => {
  const root = await mkdtemp(join(tmpdir(), "domigoo-offline-test-"));
  try {
    const names = ["manifest.json", "public.pem", "trust.json", "input.apk"].map((name) =>
      join(root, name),
    );
    const signed = JSON.stringify(envelope(manifest()));
    await Promise.all([
      writeFile(names[0], signed),
      writeFile(names[1], publicKey),
      writeFile(names[2], JSON.stringify(trust)),
      writeFile(names[3], artifact),
    ]);
    const args = [...names, root, root];
    const mockSdk = async (actual, m) => {
      assert.deepEqual(await readFile(actual), artifact);
      assert.equal(m.apk.sha256, sha(artifact));
      // Source is overwritten after the validated private copy was taken.
      await writeFile(names[3], "mutated source");
    };
    const out = await assembleOffline(args, mockSdk);
    assert.equal(out.published, false);
    assert.deepEqual(
      await readFile(
        join(out.directory, "site", "apk", "laboratorio", "18", sha(artifact) + ".apk"),
      ),
      artifact,
    );
    assert.equal(await readFile(join(out.directory, "site", "manifest.json"), "utf8"), signed);
    await writeFile(names[3], artifact);
    await assert.rejects(assembleOffline(args, mockSdk), /EEXIST/);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
