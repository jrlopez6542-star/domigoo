import fs from "node:fs";
import path from "node:path";
import { CourierApiClient } from "./api/client.js";

describe("Misión 026 — Endurecimiento D19 Móvil", () => {
  it("1) App.tsx deshabilita Permitir mientras no exista versión vigente cargada y detiene este dispositivo al revocar, incluso si el servidor no confirma", () => {
    const appSource = fs.readFileSync(path.join(process.cwd(), "src", "App.tsx"), "utf8");
    expect(appSource).toContain("disabled={loadingGeoDoc || geoDocument === null}");
    expect(appSource).toContain("if (loadingGeoDoc || geoDocument === null)");
    expect(appSource).toContain("await client.grantGeolocationConsent(geoDocument.id)");
    expect(appSource).toContain('if (!(await client.checkConsent("GEOLOCATION")))');
    const revoke = appSource.slice(
      appSource.indexOf("async function onRevokeGeolocation()"),
      appSource.indexOf("function onToggleAvailable"),
    );
    expect(revoke.indexOf("deviceSharing.current = false")).toBeLessThan(
      revoke.indexOf("await client.revokeCurrentGeolocationConsent()"),
    );
    expect(revoke).not.toContain("await client.setAvailability");
    expect(revoke).toContain("Puedes volver a intentarlo.");
  });

  it("envía la revocación de cuenta con el token restaurado, sin ID, y no acepta un éxito ambiguo", async () => {
    let confirmed = true;
    const baseUrl = "http://127.0.0.1:3001";
    const client = new CourierApiClient(baseUrl, (url, init) => {
      expect(url).toBe(baseUrl + "/v1/consents/geolocation/revoke");
      expect(init).toMatchObject({
        method: "POST",
        headers: { authorization: "Bearer sesion-restaurada" },
        body: "{}",
      });
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve(confirmed ? { revoked: true } : {}),
      });
    });
    client.setToken("sesion-restaurada");
    await expect(client.revokeCurrentGeolocationConsent()).resolves.toEqual({ revoked: true });
    confirmed = false;
    await expect(client.revokeCurrentGeolocationConsent()).rejects.toThrow(
      "No se pudo confirmar la revocación.",
    );
  });

  it("2) CourierApiClient codifica con encodeURIComponent los identificadores en ruta", async () => {
    const requestedUrls: string[] = [];
    const client = new CourierApiClient("http://127.0.0.1:3001", (input) => {
      requestedUrls.push(input);
      return Promise.resolve({
        ok: true,
        status: 200,
        json: () => Promise.resolve({ revoked: true, status: "ACCEPTED" }),
      });
    });

    await client.revokeGeolocationConsent("id/con espacio");
    await client.acceptOffer("offer/1", "idem-1");
    await client.declineOffer("offer/2");
    await client.advanceStep("order/1", "at-pickup");
    await client.submitPickupPin("order/2", "1234");
    await client.submitDeliveryPin("order/3", "5678");

    expect(requestedUrls).toEqual([
      "http://127.0.0.1:3001/v1/consents/id%2Fcon%20espacio/revoke",
      "http://127.0.0.1:3001/v1/offers/offer%2F1/accept",
      "http://127.0.0.1:3001/v1/offers/offer%2F2/decline",
      "http://127.0.0.1:3001/v1/orders/order%2F1/at-pickup",
      "http://127.0.0.1:3001/v1/orders/order%2F2/pickup-pin",
      "http://127.0.0.1:3001/v1/orders/order%2F3/delivery-pin",
    ]);
  });
});
