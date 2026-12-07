import assert from "node:assert/strict";
import { test } from "node:test";
import { labTrust, networkSecurityConfig, privateIdentity } from "./with-private-lab-build.js";

const CERT = "-----BEGIN CERTIFICATE-----\nTUlJQ2xhYg==\n-----END CERTIFICATE-----\n";

test("sin variables la compilación normal no cambia", () => {
  assert.equal(privateIdentity({}), null);
  assert.equal(labTrust({}), null);
});

test("identidad privada exige paquete DOMIGOO, versionCode entero y versión semántica", () => {
  assert.deepEqual(
    privateIdentity({
      DOMIGOO_ANDROID_PACKAGE: "com.domigoo.movil.privatepilotr3",
      DOMIGOO_ANDROID_VERSION_CODE: "12",
      DOMIGOO_VERSION_NAME: "0.2.0",
    }),
    { package: "com.domigoo.movil.privatepilotr3", versionCode: 12, versionName: "0.2.0" },
  );
  for (const bad of [
    {
      DOMIGOO_ANDROID_PACKAGE: "com.otra.app",
      DOMIGOO_ANDROID_VERSION_CODE: "12",
      DOMIGOO_VERSION_NAME: "0.2.0",
    },
    {
      DOMIGOO_ANDROID_PACKAGE: "com.domigoo.movil",
      DOMIGOO_ANDROID_VERSION_CODE: "0",
      DOMIGOO_VERSION_NAME: "0.2.0",
    },
    {
      DOMIGOO_ANDROID_PACKAGE: "com.domigoo.movil",
      DOMIGOO_ANDROID_VERSION_CODE: "12",
      DOMIGOO_VERSION_NAME: "beta",
    },
    { DOMIGOO_ANDROID_VERSION_CODE: "12" },
  ]) {
    assert.throws(() => privateIdentity(bad));
  }
});

test("la CA de laboratorio solo se acepta para hosts privados HTTPS y sin clave privada", () => {
  const read = () => CERT;
  const trust = labTrust(
    {
      DOMIGOO_LAB_CA_FILE: "ca.pem",
      EXPO_PUBLIC_API_URL: "https://10.0.2.2:18544",
      EXPO_PUBLIC_WEB_URL: "https://10.0.2.2:18543",
    },
    read,
  );
  assert.deepEqual(trust.hosts, ["10.0.2.2"]);
  assert.equal(trust.pem, CERT);
  for (const url of ["http://10.0.2.2:18544", "https://api.domigoo.co", "https://8.8.8.8"]) {
    assert.throws(() =>
      labTrust({ DOMIGOO_LAB_CA_FILE: "ca.pem", EXPO_PUBLIC_API_URL: url }, read),
    );
  }
  assert.throws(() =>
    labTrust(
      { DOMIGOO_LAB_CA_FILE: "ca.pem", EXPO_PUBLIC_API_URL: "https://10.0.2.2" },
      () => `${CERT}-----BEGIN PRIVATE KEY-----\nAA==\n-----END PRIVATE KEY-----\n`,
    ),
  );
  assert.throws(() =>
    labTrust(
      { DOMIGOO_LAB_CA_FILE: "ca.pem", EXPO_PUBLIC_API_URL: "https://10.0.2.2" },
      () => CERT + CERT,
    ),
  );
});

test("la configuración de red mantiene el texto plano prohibido y limita la CA al dominio", () => {
  const xml = networkSecurityConfig(["10.0.2.2"]);
  assert.equal((xml.match(/cleartextTrafficPermitted="false"/g) ?? []).length, 2);
  assert.match(xml, /<domain includeSubdomains="false">10\.0\.2\.2<\/domain>/);
  assert.match(xml, /<certificates src="@raw\/domigoo_lab_ca" \/>/);
  assert.doesNotMatch(xml, /src="user"/);
});
