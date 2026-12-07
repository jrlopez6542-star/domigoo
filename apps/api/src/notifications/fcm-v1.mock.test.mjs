import { strict as assert } from "node:assert";
import { generateKeyPairSync, verify } from "node:crypto";
import { test } from "node:test";
import {
  createPushSenderFromEnv,
  FcmPushSender,
  InvalidPushTokenError,
  PushDeliveryError,
} from "./push-sender.port.ts";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const fixture = {
  client_email: "test@laboratorio-domigoo.iam.gserviceaccount.com",
  private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
};
const NOW = 1700000000000;
const fixed = () => NOW;
const project = "laboratorio-domigoo";
const asJson = (x, s = 200, h = {}) => new Response(JSON.stringify(x), { status: s, headers: h });
const msg = {
  token: "synthetic-device-token",
  template: "OFFER_NEW",
  eventId: "synthetic-123",
  payload: { phone: "555-password", lat: 4.9659, deliveryAddress: "Private Address", pin: "4321" },
};
test("OAuth firmado RS256, tokens concurrentes compartidos y envío v1 sin datos personales", async () => {
  let oauth = 0,
    sends = 0;
  const sender = new FcmPushSender(
    project,
    fixture,
    async (url, req) => {
      assert.equal(req.redirect, "error");
      if (url === "https://oauth2.googleapis.com/token") {
        oauth++;
        const [head, body, sig] = req.body.get("assertion").split(".");
        assert.deepEqual(JSON.parse(Buffer.from(head, "base64url")), { alg: "RS256", typ: "JWT" });
        assert.equal(
          verify(
            "RSA-SHA256",
            Buffer.from(head + "." + body),
            publicKey,
            Buffer.from(sig, "base64url"),
          ),
          true,
        );
        const claim = JSON.parse(Buffer.from(body, "base64url"));
        assert.equal(claim.iss, fixture.client_email);
        assert.equal(claim.aud, url);
        assert.equal(claim.scope, "https://www.googleapis.com/auth/firebase.messaging");
        assert.equal(claim.iat, NOW / 1000);
        return asJson({ access_token: "fake-bearer", expires_in: 3600 });
      }
      sends++;
      assert.equal(url, "https://fcm.googleapis.com/v1/projects/" + project + "/messages:send");
      assert.equal(req.headers.authorization, "Bearer fake-bearer");
      const body = JSON.parse(req.body).message;
      assert.equal(body.token, msg.token);
      assert.deepEqual(body.data, { template: "OFFER_NEW", eventId: "synthetic-123" });
      assert.equal(body.android.notification.channel_id, "domigoo_ofertas");
      assert.equal(body.android.notification.tag, "synthetic-123");
      for (const s of ["555-password", "Private Address", "4321", "4.9659"])
        assert.equal(req.body.includes(s), false);
      return asJson({ name: "test-message" });
    },
    fixed,
  );
  await Promise.all([sender.send(msg), sender.send(msg), sender.send(msg)]);
  assert.equal(oauth, 1);
  assert.equal(sends, 3);
});
test("renueva OAuth una sola vez si FCM devuelve 401", async () => {
  let oauth = 0,
    sends = 0;
  const sender = new FcmPushSender(
    project,
    fixture,
    async (_url, req) => {
      if (req.body instanceof URLSearchParams)
        return asJson({ access_token: "fake-" + ++oauth, expires_in: 3600 });
      return ++sends === 1 ? asJson({}, 401) : asJson({});
    },
    fixed,
  );
  await sender.send(msg);
  assert.equal(oauth, 2);
  assert.equal(sends, 2);
});
test("distingue UNREGISTERED de un 404 ambiguo y respeta Retry-After saneado", async () => {
  const out = [
    asJson(
      {
        error: {
          details: [
            {
              "@type": "type.googleapis.com/google.firebase.fcm.v1.FcmError",
              errorCode: "UNREGISTERED",
            },
          ],
        },
      },
      404,
    ),
    asJson({ error: { message: "sensitive-token" } }, 404),
    asJson({}, 429, { "retry-after": "62" }),
  ];
  const s = new FcmPushSender(
    project,
    fixture,
    async (_u, r) =>
      r.body instanceof URLSearchParams
        ? asJson({ access_token: "fake", expires_in: 3600 })
        : out.shift(),
    fixed,
  );
  await assert.rejects(s.send(msg), InvalidPushTokenError);
  await assert.rejects(
    s.send(msg),
    (e) =>
      e instanceof PushDeliveryError && e.status === 404 && !e.message.includes("sensitive-token"),
  );
  await assert.rejects(
    s.send(msg),
    (e) => e instanceof PushDeliveryError && e.status === 429 && e.retryAfterSeconds === 62,
  );
});
test("una clave antigua no habilita FCM, y activar sin configuración falla", async () => {
  const disabled = createPushSenderFromEnv({ NODE_ENV: "production", FCM_SERVER_KEY: "obsolete" });
  await disabled.send(msg);
  assert.equal(disabled.enabled, false);
  assert.throws(
    () => createPushSenderFromEnv({ FCM_ENABLED: "true" }),
    /FCM_CONFIGURATION_REQUIRED/,
  );
});
