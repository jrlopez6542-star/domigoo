import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { CourierApiClient, CourierApiError, type FetchLike } from "./api/client.js";
import { resolveApiBaseUrl, resolveWebBaseUrl, trackingLink } from "./config/endpoints.js";
import {
  canReleaseOrder,
  colombianPhone,
  contactLinks,
  mapsDirections,
  shouldShareLocation,
} from "./state/journey.js";
import { OfferAlerts, offerCountdown, sortLiveOffers, startSerialPoll } from "./state/offers.js";
import { closeSession, restoreSession, SESSION_KEY, sessionKeyForOrigin } from "./state/session.js";
import {
  canSubmitVerification,
  checkDocument,
  isIsoDate,
  requiredDocuments,
} from "./state/verification.js";

const safeApi = "https://api.example.test";
const safeWeb = "https://web.example.test";

function body(value: unknown = {}, status = 200): Awaited<ReturnType<FetchLike>> {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(value) };
}

describe("Órdenes 071 y 075: configuración y sesión", () => {
  it("normaliza orígenes y nunca usa fallback inseguro fuera de desarrollo", () => {
    expect(resolveApiBaseUrl({ env: undefined, isDev: true })).toBe("http://127.0.0.1:3001");
    expect(resolveApiBaseUrl({ env: "http://lan.test:3001/", isDev: true })).toBe(
      "http://lan.test:3001",
    );
    expect(resolveApiBaseUrl({ env: " https://api.example.test/// ", isDev: false })).toBe(safeApi);
    expect(resolveApiBaseUrl({ env: undefined, isDev: false })).toBeNull();
    for (const invalid of [
      "http://api.example.test",
      "javascript:alert(1)",
      "https://example.test:abc",
      "https://u:p@api.example.test",
      "https://api.example.test/a",
      "https://api.example.test/?key=1",
    ])
      expect(resolveApiBaseUrl({ env: invalid, isDev: false })).toBeNull();
    expect(resolveWebBaseUrl({ env: undefined, isDev: true })).toBe("http://localhost:3000");
    expect(resolveWebBaseUrl({ env: undefined, isDev: false })).toBeNull();
    expect(resolveWebBaseUrl({ env: `${safeWeb}/`, isDev: false })).toBe(safeWeb);
    expect(sessionKeyForOrigin(safeApi)).not.toBe(sessionKeyForOrigin(safeWeb));
  });

  it("acepta tokens respetando mayúsculas, sin redirigir a dominios o esquemas ajenos", () => {
    expect(trackingLink("  Ab-_f77   ", safeWeb)).toBe(`${safeWeb}/tracking/Ab-_f77`);
    expect(trackingLink(`${safeWeb}/tracking/Ab-_f77/?hola=1`, safeWeb)).toBe(
      `${safeWeb}/tracking/Ab-_f77`,
    );
    for (const invalid of [
      "javascript:alert(1)",
      "http://web.example.test/tracking/Aa",
      "https://web.example.test.other.test/tracking/Aa",
      "https://web.example.test@other.test/tracking/a",
      "//web.example.test/tracking/Aa",
      `${safeWeb}/tracking/a%2Fb`,
      `${safeWeb}/tracking/%ZZ`,
    ])
      expect(trackingLink(invalid, safeWeb)).toBeNull();
  });

  it("no deja dominios de despliegue escritos en el código móvil", () => {
    function scan(path: string) {
      for (const entry of readdirSync(path, { withFileTypes: true })) {
        const currentPath = join(path, entry.name);
        if (entry.isDirectory()) scan(currentPath);
        else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".spec.ts")) {
          expect(readFileSync(currentPath, "utf8")).not.toMatch(/\b[a-z0-9-]+\.vercel\.app\b/i);
        }
      }
    }
    scan(join(process.cwd(), "src"));
  });

  it("restaura perfil, consentimiento y pedido propio; nunca copia los PIN de la API", async () => {
    const calls: string[] = [];
    const client = new CourierApiClient(safeApi, (url, init) => {
      calls.push(url);
      expect(init?.headers?.["authorization"]).toBe("Bearer token-ficticio");
      const path = new URL(url).pathname;
      if (path === "/v1/couriers/me")
        return Promise.resolve(body({ id: "courier", status: "APPROVED" }));
      if (path === "/v1/consents/current") return Promise.resolve(body({ active: true }));
      if (path === "/v1/orders/mine")
        return Promise.resolve(
          body({
            role: "COURIER",
            orders: [
              { id: "historico", status: "DELIVERED" },
              {
                id: "prueba",
                status: "PICKED_UP",
                pickupPin: "123456",
                deliveryPin: "123456",
                restaurantPhone: "+573001234567",
                dropoffAddress: "Calle de prueba",
                dropoffLatitude: 4.9,
                dropoffLongitude: -73.9,
              },
            ],
          }),
        );
      return Promise.resolve(body({ mustChangePassword: false }));
    });
    const session = await restoreSession(client, {
      getItemAsync: (key) => {
        expect(key).toBe(SESSION_KEY);
        return Promise.resolve("token-ficticio");
      },
      deleteItemAsync: () => Promise.reject(new Error("No debe borrar token vigente")),
    });
    expect(session).toEqual({
      kind: "signed_in",
      profile: { id: "courier", status: "APPROVED" },
      geo: true,
      order: {
        id: "prueba",
        status: "PICKED_UP",
        dropoffAddress: "Calle de prueba",
        dropoffLatitude: 4.9,
        dropoffLongitude: -73.9,
      },
    });
    expect(calls).toContain(`${safeApi}/v1/consents/current?purpose=GEOLOCATION`);
  });

  it("si pierde la red conserva la sesión y si recibe 401 la elimina", async () => {
    const cleared: string[] = [];
    const storage = {
      getItemAsync: () => Promise.resolve("token-ficticio"),
      deleteItemAsync: (key: string) => {
        cleared.push(key);
        return Promise.resolve();
      },
    };
    const offline = new CourierApiClient(safeApi, () =>
      Promise.reject(new TypeError("failed to fetch")),
    );
    expect(await restoreSession(offline, storage)).toEqual({ kind: "offline" });
    expect(cleared).toEqual([]);
    const expired = new CourierApiClient(safeApi, () => Promise.resolve(body({}, 401)));
    expect(await restoreSession(expired, storage)).toEqual({ kind: "anonymous" });
    expect(cleared).toEqual([SESSION_KEY]);
    await closeSession(offline, storage);
    expect(cleared).toEqual([SESSION_KEY, SESSION_KEY]);
  });

  it("bloquea el uso cuando la contraseña debe cambiar y envía el contrato exacto", async () => {
    const request: Parameters<FetchLike>[] = [];
    const client = new CourierApiClient(safeApi, (...args) => {
      request.push(args);
      if (args[0].endsWith("/me"))
        return Promise.resolve(body({ code: "PASSWORD_CHANGE_REQUIRED" }, 403));
      return Promise.resolve(body({ ok: true }));
    });
    expect(
      await restoreSession(client, {
        getItemAsync: () => Promise.resolve("token-ficticio"),
        deleteItemAsync: () => Promise.resolve(),
      }),
    ).toEqual({ kind: "change_password" });
    await client.changePassword("actual-de-prueba", "nueva-de-prueba");
    expect(request[1]).toMatchObject([
      `${safeApi}/v1/auth/change-password`,
      {
        method: "POST",
        body: JSON.stringify({
          currentPassword: "actual-de-prueba",
          newPassword: "nueva-de-prueba",
        }),
      },
    ]);
    const badPassword = new CourierApiClient(safeApi, () =>
      Promise.resolve(body({ message: "La contraseña actual no es correcta" }, 422)),
    );
    await expect(
      badPassword.changePassword("incorrecta-de-prueba", "nueva-de-prueba"),
    ).rejects.toThrow("La contraseña actual");
  });
});

describe("Órdenes 072 y 073: ofertas, pedido y GPS", () => {
  it("parsea offerId, exige expiración válida y excluye contacto antes de aceptar", async () => {
    const expiresAt = new Date(120_000).toISOString();
    const client = new CourierApiClient(safeApi, (url) => {
      if (url.endsWith("/accept"))
        return Promise.resolve(body({ message: "La oferta ya no se puede aceptar" }, 409));
      expect(url.endsWith("/v1/offers/available")).toBe(true);
      return Promise.resolve(
        body({
          offers: [
            {
              offerId: "of",
              orderId: "ord",
              expiresAt,
              deliveryFeeCop: 4500,
              pickupAddress: "A",
              dropoffAddress: "B",
              customerPhone: "+573001234567",
            },
            { offerId: "invalid", expiresAt: "bad" },
          ],
        }),
      );
    });
    expect(await client.getAvailableOffers()).toEqual([
      {
        id: "of",
        orderId: "ord",
        status: "PENDING",
        expiresAt,
        deliveryFeeCop: 4500,
        pickupAddress: "A",
        dropoffAddress: "B",
      },
    ]);
    await expect(client.acceptOffer("of", "key")).rejects.toMatchObject({ status: 409 });
  });

  it("ordena, muestra y expira ofertas sin repetir avisos innecesariamente", () => {
    const close = { id: "first", expiresAt: new Date(60_000).toISOString() };
    const later = { id: "second", expiresAt: new Date(120_000).toISOString() };
    expect(sortLiveOffers([later, close], 0)).toEqual([close, later]);
    expect(sortLiveOffers([later, close], 60_000)).toEqual([later]);
    expect(offerCountdown(close.expiresAt, 10_000)).toBe("00:50");
    expect(offerCountdown(close.expiresAt, 60_000)).toBe("00:00");
    const alerts = new OfferAlerts();
    expect(alerts.step(["a", "b"], 100)).toEqual(["new", "new"]);
    expect(alerts.step(["a", "b"], 60_099)).toEqual([]);
    alerts.answer("b");
    expect(alerts.step(["a", "b"], 60_100)).toEqual(["repeat"]);
    expect(alerts.step(["a", "b"], 120_000)).toEqual([]);
  });

  it("el sondeo no se solapa y detiene callbacks tras pausa", async () => {
    let count = 0;
    let alive: (() => boolean) | undefined;
    let unblock: (() => void) | undefined;
    const stop = startSerialPoll(
      async (running) => {
        count += 1;
        alive = running;
        await new Promise<void>((resolve) => {
          unblock = resolve;
        });
      },
      2,
      () => {
        throw new Error("Sin fallo esperado");
      },
    );
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(count).toBe(1);
    expect(alive?.()).toBe(true);
    stop();
    expect(alive?.()).toBe(false);
    unblock?.();
    await new Promise((resolve) => setTimeout(resolve, 15));
    expect(count).toBe(1);
  });

  it("requiere primer plano, consentimiento, permiso y una actividad para enviar ubicación", () => {
    const enabled = {
      foreground: true,
      permission: true,
      consent: true,
      available: true,
      activeOrder: false,
    };
    expect(shouldShareLocation(enabled)).toBe(true);
    expect(shouldShareLocation({ ...enabled, available: false, activeOrder: true })).toBe(true);
    expect(shouldShareLocation({ ...enabled, available: false })).toBe(false);
    expect(shouldShareLocation({ ...enabled, foreground: false })).toBe(false);
    expect(shouldShareLocation({ ...enabled, permission: false })).toBe(false);
    expect(shouldShareLocation({ ...enabled, consent: false })).toBe(false);
    expect(canReleaseOrder("AT_PICKUP")).toBe(true);
    expect(canReleaseOrder("PICKED_UP")).toBe(false);
    expect(colombianPhone("+57 300-123-4567")).toBe("573001234567");
    expect(contactLinks("3001234567")).toEqual({
      tel: "tel:+573001234567",
      whatsapp: "https://wa.me/573001234567",
    });
    expect(contactLinks("+1 415 555 5555")).toBeNull();
    expect(mapsDirections(4.9, -73.9)).toContain("destination=4.9%2C-73.9");
    expect(mapsDirections(95, -73.9)).toBeNull();
  });

  it("envía motivo y ruta codificada al soltar", async () => {
    const c = new CourierApiClient(safeApi, (url, init) => {
      expect(url).toBe(`${safeApi}/v1/orders/orden%2Fdemo/cancel`);
      expect(init?.body).toBe(JSON.stringify({ reason: "Motivo ficticio" }));
      return Promise.resolve(body({ status: "CANCELLED" }));
    });
    await expect(c.cancelOrder("orden/demo", "Motivo ficticio")).resolves.toEqual({
      status: "CANCELLED",
    });
  });
});

describe("Orden 074: vehículo y documentos", () => {
  it("aplica requisitos por tipo, comprueba imágenes y fechas", () => {
    expect(requiredDocuments("BICYCLE")).toEqual(["NATIONAL_ID", "VEHICLE_PHOTO", "PROFILE_PHOTO"]);
    expect(requiredDocuments("ELECTRIC")).toEqual(requiredDocuments("BICYCLE"));
    expect(requiredDocuments("MOTORCYCLE")).toHaveLength(6);
    const files = { NATIONAL_ID: true, VEHICLE_PHOTO: true, PROFILE_PHOTO: true };
    expect(canSubmitVerification("ELECTRIC", files)).toBe(true);
    expect(canSubmitVerification("MOTORCYCLE", files)).toBe(false);
    expect(checkDocument("image/jpeg", 10 * 1024 * 1024)).toBeNull();
    expect(checkDocument("image/png", 10 * 1024 * 1024 + 1)).toMatch(/supera 10/);
    expect(checkDocument("text/html", 512)).toMatch(/JPEG o PNG/);
    expect(checkDocument("image/jpeg", undefined)).toMatch(/comprobar/);
    expect(isIsoDate("2027-02-29")).toBe(false);
    expect(isIsoDate("2028-02-29")).toBe(true);
  });

  it("delega el boundary a React Native y propaga el mensaje de consentimiento", async () => {
    const client = new CourierApiClient(safeApi, (url, init) => {
      expect(url).toBe(`${safeApi}/v1/couriers/me/documents`);
      expect(init?.headers?.["content-type"]).toBeUndefined();
      expect(init?.body).toBeUndefined();
      expect(init?.formData?.get("type")).toBe("SOAT");
      expect(init?.formData?.get("declaredExpiresOn")).toBe("2029-01-10");
      expect(init?.formData?.has("file")).toBe(true);
      return Promise.resolve(body({ message: "Hace falta el consentimiento de documentos" }, 422));
    });
    await expect(
      client.uploadDocument(
        "SOAT",
        { uri: "file:///foto-ficticia.jpg", name: "foto.jpg", type: "image/jpeg" },
        "2029-01-10",
      ),
    ).rejects.toEqual(
      expect.objectContaining({
        status: 422,
        message: "Hace falta el consentimiento de documentos",
      } satisfies Partial<CourierApiError>),
    );
  });

  it.each(["PENDING_HUMAN", "NEEDS_CHANGES"])(
    "mantiene el resultado %s de la solicitud",
    async (status) => {
      const client = new CourierApiClient(safeApi, (url, init) => {
        expect(url).toBe(`${safeApi}/v1/couriers/me/verification-cases`);
        expect(init?.method).toBe("POST");
        return Promise.resolve(body({ id: "verificacion-ficticia", status }));
      });
      expect(await client.submitVerification()).toEqual({ id: "verificacion-ficticia", status });
    },
  );
});
