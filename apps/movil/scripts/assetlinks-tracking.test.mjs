import { test } from "node:test";
import assert from "node:assert/strict";
import { buildAssetLinks } from "./assetlinks-tracking.mjs";

test("uses the exact package and normalizes the configured certificate", () => {
  const packageName = "test.domigoo.movil";
  const digest = "07".repeat(32);
  const [association] = buildAssetLinks({ packageName, sha256: digest });
  assert.equal(association.target.package_name, packageName);
  assert.equal(association.target.sha256_cert_fingerprints[0], Array(32).fill("07").join(":"));
});
test("rejects incomplete identity and the known laboratory certificate", () => {
  assert.throws(() => buildAssetLinks({ packageName: "bad", sha256: "00".repeat(32) }));
  assert.throws(() => buildAssetLinks({ packageName: "test.domigoo.movil", sha256: "00" }));
  assert.throws(() =>
    buildAssetLinks({
      packageName: "test.domigoo.movil",
      sha256: "fac61745dc0903786fb9ede62a962b399f7348f0bb6f899b8332667591033b9c",
    }),
  );
});
