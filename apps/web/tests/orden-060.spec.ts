import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_060_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-060");

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

type MockOffer = {
  offerId: string;
  orderId: string;
  referenceCode: string;
  restaurantName: string;
  branchName: string;
  pickupAddress: string;
  dropoffAddress: string;
  deliveryFeeCop: number;
  expiresAt: string;
};

async function saveShot(page: Page, filename: string): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS_DIR, filename),
    fullPage: true,
  });
}

async function assertNoHorizontalOverflow(page: Page, maxWidth: number): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(maxWidth);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

async function installBrowserMocks(
  page: Page,
  options?: { denyGeolocation?: boolean },
): Promise<void> {
  const denyGeo = options?.denyGeolocation === true;
  await page.addInitScript((shouldDenyGeo: boolean) => {
    window.localStorage.setItem("domigoo.activeRole", "COURIER");
    window.localStorage.removeItem("domigoo.courierSoundAlertsEnabled");

    const tracker = {
      vibrateCalls: [] as Array<number | number[]>,
      audioStarts: 0,
      wakeLockRequests: 0,
      wakeLockReleases: 0,
      geoMode: shouldDenyGeo ? "denied" : "ok",
    };
    (window as unknown as { __orden060?: typeof tracker }).__orden060 = tracker;

    Object.defineProperty(navigator, "vibrate", {
      configurable: true,
      value: (pattern: number | number[]) => {
        tracker.vibrateCalls.push(pattern);
        return true;
      },
    });

    class FakeAudioContext {
      currentTime = 0;
      state = "running";
      destination = {};
      resume() {
        return Promise.resolve();
      }
      createOscillator() {
        return {
          type: "sine",
          frequency: { setValueAtTime: () => undefined },
          connect: () => undefined,
          start: () => {
            tracker.audioStarts += 1;
          },
          stop: () => undefined,
        };
      }
      createGain() {
        return {
          gain: {
            setValueAtTime: () => undefined,
            exponentialRampToValueAtTime: () => undefined,
          },
          connect: () => undefined,
        };
      }
    }
    Object.defineProperty(window, "AudioContext", {
      configurable: true,
      value: FakeAudioContext,
    });

    Object.defineProperty(navigator, "wakeLock", {
      configurable: true,
      value: {
        request: () => {
          tracker.wakeLockRequests += 1;
          return Promise.resolve({
            released: false,
            release: () => {
              tracker.wakeLockReleases += 1;
              return Promise.resolve();
            },
            addEventListener: () => undefined,
          });
        },
      },
    });

    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: {
        getCurrentPosition: (
          onSuccess: (pos: {
            coords: { longitude: number; latitude: number; accuracy: number };
          }) => void,
          onError: (err: { code: number; PERMISSION_DENIED: number }) => void,
        ) => {
          if (tracker.geoMode === "denied") {
            onError({ code: 1, PERMISSION_DENIED: 1 });
            return;
          }
          onSuccess({
            coords: { longitude: -73.9135, latitude: 4.9658, accuracy: 12 },
          });
        },
      },
    });
  }, denyGeo);
}

async function setupCourierApiMocks(
  page: Page,
  options: {
    getOffers: () => MockOffer[];
    onLocationPost?: (body: unknown) => void;
    onAvailabilityPost?: (state: string) => void;
  },
): Promise<void> {
  await page.route("**/api/proxy/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const method = route.request().method();
    const pathname = reqUrl.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (pathname.endsWith("/auth/me") && method === "GET") {
      return json({
        id: "u-courier-060",
        email: "domiciliario-060@example.invalid",
        phoneE164: "+573001110060",
        status: "ACTIVE",
        mustChangePassword: false,
      });
    }
    if (pathname.endsWith("/couriers/me") && method === "GET") {
      return json({
        id: "cour-060",
        status: "APPROVED",
        firstName: "Mateo",
        lastName: "Prueba",
      });
    }
    if (pathname.endsWith("/consents/current") && method === "GET") {
      return json({ active: true });
    }
    if (pathname.endsWith("/couriers/assignment-policy") && method === "GET") {
      return json({ published: false });
    }
    if (pathname.endsWith("/orders/mine") && method === "GET") {
      return json({ role: "COURIER", orders: [] });
    }
    if (pathname.endsWith("/offers/available") && method === "GET") {
      return json({ offers: options.getOffers() });
    }
    if (pathname.endsWith("/couriers/me/availability") && method === "POST") {
      const body = route.request().postDataJSON() as { state?: string };
      const state = body.state === "AVAILABLE" ? "AVAILABLE" : "OFFLINE";
      options.onAvailabilityPost?.(state);
      return json({ state }, 201);
    }
    if (pathname.endsWith("/couriers/me/location") && method === "POST") {
      options.onLocationPost?.(route.request().postDataJSON());
      return json({ recorded: true }, 201);
    }
    return json({});
  });
}

test.describe("ORDEN 060 — Domiciliario web: avisos sonoros/vibración y ubicación en vivo", () => {
  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: activar avisos, conectarse Disponible, ubicación en vivo 30s, oferta nueva con sonido/vibración/título/cuenta regresiva y vencimiento`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.clock.install({ time: new Date("2026-12-03T15:00:00.000Z") });
      await installBrowserMocks(page);

      let offers: MockOffer[] = [];
      const locationPayloads: unknown[] = [];

      await setupCourierApiMocks(page, {
        getOffers: () => offers,
        onLocationPost: (payload) => {
          locationPayloads.push(payload);
        },
      });

      // 1) Inicio: aviso de activar sonido y botón >= 44x44
      await page.goto("/domiciliario", { waitUntil: "networkidle" });
      await expect(page.getByTestId("courier-sound-inactive-notice")).toHaveText(
        "Activa los avisos para oír las ofertas nuevas",
      );
      const enableSoundBtn = page.getByTestId("courier-enable-sound-btn");
      await expect(enableSoundBtn).toBeVisible();
      const soundBox = await enableSoundBtn.boundingBox();
      expect(soundBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(soundBox?.width ?? 0).toBeGreaterThanOrEqual(44);

      await enableSoundBtn.click();
      await expect(page.getByTestId("courier-sound-active-badge")).toBeVisible();
      const storedPref = await page.evaluate(() =>
        window.localStorage.getItem("domigoo.courierSoundAlertsEnabled"),
      );
      expect(storedPref).toBe("1");

      const audioAfterTestTone = await page.evaluate(
        () =>
          (window as unknown as { __orden060?: { audioStarts: number } }).__orden060?.audioStarts ??
          0,
      );
      expect(audioAfterTestTone).toBeGreaterThan(0);

      // 2) Ir a Ubicación y conectarse Disponible -> Wake Lock + aviso pantalla abierta + envío ubicación
      await page.getByTestId("nav-domiciliario-ubicacion-bottom").click();
      await expect(page).toHaveURL(/\/domiciliario\/ubicacion$/);
      const availableBtn = page.getByTestId("courier-go-available-btn");
      const availBox = await availableBtn.boundingBox();
      expect(availBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await availableBtn.click();

      await expect(page.getByTestId("courier-ubicacion-keep-screen-notice")).toHaveText(
        "Mantén esta pantalla abierta para recibir ofertas.",
      );
      await expect(page.getByTestId("courier-ubicacion-live-status")).toContainText(
        "Compartiendo ubicación en vivo · última hace",
      );
      expect(locationPayloads.length).toBeGreaterThanOrEqual(1);
      // Ninguna coordenada persistida en localStorage
      const allStorage = await page.evaluate(() => JSON.stringify(window.localStorage));
      expect(allStorage).not.toContain("-73.9135");
      expect(allStorage).not.toContain("4.9658");

      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-060-ubicacion-en-vivo-${String(viewport.width)}px.png`);

      // 3) Volver a Inicio y recibir una oferta nueva en el siguiente sondeo de 10 s
      await page.getByTestId("nav-domiciliario-inicio-bottom").click();
      await expect(page).toHaveURL(/\/domiciliario$/);
      await expect(page.getByTestId("courier-keep-screen-open-notice")).toHaveText(
        "Mantén esta pantalla abierta para recibir ofertas.",
      );

      const audioBeforeOffer = await page.evaluate(
        () =>
          (window as unknown as { __orden060?: { audioStarts: number } }).__orden060?.audioStarts ??
          0,
      );
      offers = [
        {
          offerId: "off-060-new",
          orderId: "ord-060-new",
          referenceCode: "060NEW",
          restaurantName: "Arepas Tocancipá",
          branchName: "Sede Parque",
          pickupAddress: "Carrera 6 # 9-18",
          dropoffAddress: "Barrio La Esmeralda",
          deliveryFeeCop: 7000,
          expiresAt: "2026-12-03T15:03:10.000Z",
        },
      ];

      await page.clock.runFor(10_100);

      await expect(page.getByTestId("courier-offer-card-off-060-new")).toBeVisible();
      await expect(page.getByTestId("courier-offer-countdown-off-060-new")).toHaveText(
        /^Vence en 0[23]:\d{2}$/,
      );
      await expect(page).toHaveTitle("(1) Nueva oferta · DOMIGOO");

      const metricsAfterNew = await page.evaluate(
        () =>
          (
            window as unknown as {
              __orden060?: {
                audioStarts: number;
                vibrateCalls: Array<number | number[]>;
                wakeLockRequests: number;
              };
            }
          ).__orden060,
      );
      expect(metricsAfterNew?.audioStarts ?? 0).toBeGreaterThan(audioBeforeOffer);
      expect(metricsAfterNew?.vibrateCalls).toContainEqual([200, 100, 200]);
      expect(metricsAfterNew?.wakeLockRequests ?? 0).toBeGreaterThanOrEqual(1);

      const acceptBtn = page.getByTestId("courier-accept-offer-off-060-new");
      const acceptBox = await acceptBtn.boundingBox();
      expect(acceptBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(acceptBox?.width ?? 0).toBeGreaterThanOrEqual(44);

      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-060-oferta-nueva-${String(viewport.width)}px.png`);

      // 4) A los 60 s repite sonido UNA vez; al llegar a 00:00 se deshabilita y en el siguiente sondeo desaparece
      const audioAtDetect = metricsAfterNew?.audioStarts ?? 0;
      await page.clock.runFor(60_100);
      const audioAfter60s = await page.evaluate(
        () =>
          (window as unknown as { __orden060?: { audioStarts: number } }).__orden060?.audioStarts ??
          0,
      );
      expect(audioAfter60s).toBeGreaterThan(audioAtDetect);

      // Avanzar hasta justo después de expiresAt (15:03:10Z) manteniendo la oferta en respuesta -> queda deshabilitada
      await page.clock.runFor(120_500);
      await expect(page.getByTestId("courier-accept-offer-off-060-new")).toBeDisabled();
      await expect(page.getByTestId("courier-accept-offer-off-060-new")).toHaveText(
        "Oferta vencida",
      );

      // En el siguiente sondeo (10 s) la API ya no devuelve la oferta vencida -> desaparece y restaura el título
      offers = [];
      await page.clock.runFor(10_500);
      await expect(page.getByTestId("courier-offer-card-off-060-new")).toHaveCount(0);
      await expect(page).not.toHaveTitle("(1) Nueva oferta · DOMIGOO");

      // 5) Silenciar avisos guarda "0" en localStorage y vuelve a mostrar el aviso
      await page.getByTestId("courier-mute-sound-btn").click();
      await expect(page.getByTestId("courier-sound-inactive-notice")).toBeVisible();
      expect(
        await page.evaluate(() => window.localStorage.getItem("domigoo.courierSoundAlertsEnabled")),
      ).toBe("0");
    });
  }

  test("si el permiso de ubicación es denegado muestra el aviso sin pasar a OFFLINE y conserva el botón manual", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.clock.install({ time: new Date("2026-12-03T15:00:00.000Z") });
    await installBrowserMocks(page, { denyGeolocation: true });

    let locationPosts = 0;
    await setupCourierApiMocks(page, {
      getOffers: () => [],
      onLocationPost: () => {
        locationPosts += 1;
      },
    });

    await page.goto("/domiciliario/ubicacion", { waitUntil: "domcontentloaded" });
    await page.getByTestId("courier-go-available-btn").click();

    await expect(page.getByTestId("courier-ubicacion-unavailable-notice")).toHaveText(
      "Sin ubicación: no recibirás ofertas hasta recuperarla.",
    );
    // No cambia a OFFLINE automáticamente
    await expect(page.getByTestId("courier-availability-pill")).toContainText("Disponible");
    expect(locationPosts).toBe(0);

    // El botón manual de respaldo sigue funcionando
    await page.getByRole("button", { name: "Reportar ubicación" }).click();
    expect(locationPosts).toBe(1);
    await assertNoHorizontalOverflow(page, 390);
  });

  for (const viewport of VIEWPORTS) {
    test(`ORDEN 062c a ${String(viewport.width)}px: si couriers/me/location responde 422 AVAILABILITY_NOT_ACTIVE detiene envíos y pasa a Desconectado con aviso claro`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.clock.install({ time: new Date("2026-12-03T15:00:00.000Z") });
      await installBrowserMocks(page);

      let locationPosts = 0;
      await page.route("**/api/proxy/**", async (route) => {
        const reqUrl = new URL(route.request().url());
        const method = route.request().method();
        const pathname = reqUrl.pathname;
        const json = (body: unknown, status = 200) =>
          route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

        if (pathname.endsWith("/auth/me") && method === "GET") {
          return json({
            id: "u-courier-062c",
            email: "domiciliario-062c@example.invalid",
            phoneE164: "+573001110620",
            status: "ACTIVE",
            mustChangePassword: false,
          });
        }
        if (pathname.endsWith("/couriers/me") && method === "GET") {
          return json({
            id: "cour-062c",
            status: "APPROVED",
            firstName: "Mateo",
            lastName: "Prueba",
          });
        }
        if (pathname.endsWith("/consents/current") && method === "GET") {
          return json({ active: true });
        }
        if (pathname.endsWith("/couriers/me/availability") && method === "POST") {
          return json({ state: "AVAILABLE" }, 201);
        }
        if (pathname.endsWith("/couriers/me/location") && method === "POST") {
          locationPosts += 1;
          if (locationPosts === 1) {
            return json({ recorded: true }, 201);
          }
          return json(
            {
              code: "AVAILABILITY_NOT_ACTIVE",
              message: "La disponibilidad no está activa",
            },
            422,
          );
        }
        if (pathname.endsWith("/offers/available")) {
          return json({ offers: [] });
        }
        if (pathname.endsWith("/orders/mine")) {
          return json({ role: "COURIER", orders: [] });
        }
        return json({});
      });

      await page.goto("/domiciliario/ubicacion", { waitUntil: "networkidle" });
      await page.getByTestId("courier-go-available-btn").click();
      await expect(page.getByTestId("courier-availability-pill")).toContainText("Disponible");
      // El primer envío depende del callback asíncrono de geolocalización: se espera, no se lee al instante.
      await expect.poll(() => locationPosts).toBe(1);

      // A los 30 s el servidor responde 422 AVAILABILITY_NOT_ACTIVE -> pasa a Desconectado y detiene reintentos
      await page.clock.runFor(30_200);
      await expect.poll(() => locationPosts).toBe(2);
      await expect(page.getByTestId("courier-availability-pill")).toContainText("Desconectado");
      await expect(page.getByRole("status").first()).toContainText(
        "Tu disponibilidad pasó a Desconectado en el servidor",
      );
      await expect(page.getByTestId("courier-ubicacion-unavailable-notice")).toHaveCount(0);

      // 60 s adicionales: cero reintentos automáticos
      await page.clock.runFor(60_500);
      expect(locationPosts).toBe(2);
      await assertNoHorizontalOverflow(page, viewport.width);
    });
  }
});
