import assert from "node:assert/strict";
import { test } from "node:test";
import { addTrackingAlias, trackingAppLinksHost } from "./with-tracking-app-links.js";

test("R12: sin la variable explícita no se declara ningún dominio", () => {
  assert.equal(trackingAppLinksHost({}), null);
  assert.equal(trackingAppLinksHost({ EXPO_PUBLIC_WEB_URL: "https://web.domigoo.test" }), null);
  assert.equal(
    trackingAppLinksHost({
      DOMIGOO_ENABLE_ANDROID_APP_LINKS: "1",
      EXPO_PUBLIC_WEB_URL: "https://a.test",
    }),
    null,
  );
});

test("R12: activado exige un origen HTTPS público sin ruta, puerto ni IP", () => {
  const on = { DOMIGOO_ENABLE_ANDROID_APP_LINKS: "true" };
  assert.equal(
    trackingAppLinksHost({ ...on, EXPO_PUBLIC_WEB_URL: "https://Web.Domigoo.test/" }),
    "web.domigoo.test",
  );
  for (const bad of [
    undefined,
    "http://web.domigoo.test",
    "https://web.domigoo.test/app",
    "https://web.domigoo.test:8443",
    "https://192.168.1.10",
    "https://localhost",
  ]) {
    assert.throws(() => trackingAppLinksHost({ ...on, EXPO_PUBLIC_WEB_URL: bad }));
  }
});

test("R12: agrega un único alias verificable sólo para /tracking/", () => {
  const manifest = { manifest: { application: [{ $: {}, activity: [] }] } };
  addTrackingAlias(manifest, "web.domigoo.test");
  addTrackingAlias(manifest, "web.domigoo.test");
  const aliases = manifest.manifest.application[0]["activity-alias"];
  assert.equal(aliases.length, 1);
  const filter = aliases[0]["intent-filter"][0];
  assert.equal(filter.$["android:autoVerify"], "true");
  assert.deepEqual(filter.data[0].$, {
    "android:scheme": "https",
    "android:host": "web.domigoo.test",
    "android:pathPrefix": "/tracking/",
  });
});
