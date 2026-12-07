import { CONTACT_NOTICE_MOCK, RESTAURANT_TERMS_MOCK } from "./contact-fixture";
import { spawn, type ChildProcess } from "node:child_process";
import { mkdirSync } from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_076_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-076");

const CANCELLED_ORDER_ID = "ord-076-cancelled";
const TRACKING_TOKEN = "trk_076_cancelado_ficticio";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

async function reserveEphemeralPort(): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const addr = probe.address();
      if (addr === null || typeof addr === "string") {
        probe.close(() => {
          reject(new Error("No se pudo asignar un puerto libre en 127.0.0.1"));
        });
        return;
      }
      const { port } = addr;
      probe.close((err) => {
        if (err) {
          reject(err);
        } else {
          resolve(port);
        }
      });
    });
  });
}

async function waitForHttpReady(url: string, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.status < 500) {
        return;
      }
    } catch {
      // Servidor aún arrancando
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`El servidor web de seguimiento no respondió a tiempo en ${url}`);
}

async function saveShot(page: Page, filename: string): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS_DIR, filename),
    fullPage: true,
  });
}

async function assertNoHorizontalOverflow(page: Page, maxWidth: number) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(maxWidth);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

async function setupRestaurantCancelMocks(
  page: Page,
  options?: {
    missingDetailFields?: boolean;
    onDetailFetch?: () => void;
  },
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("domigoo.activeRole", "RESTAURANT");
  });

  await page.route("**/api/proxy/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const method = route.request().method();
    const pathname = reqUrl.pathname;
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (reqUrl.pathname.endsWith("/legal-documents/current/ORDER_CONTACT_NOTICE"))
      return json(CONTACT_NOTICE_MOCK);
    if (reqUrl.pathname.endsWith("/legal-documents/current/TERMS_RESTAURANT"))
      return json(RESTAURANT_TERMS_MOCK);

    if (pathname.endsWith("/auth/me") && method === "GET") {
      return json({
        id: "user-rest-076",
        email: "restaurante-076@example.invalid",
        phoneE164: null,
        status: "ACTIVE",
        mustChangePassword: false,
      });
    }

    if (pathname.endsWith("/branches/mine") && method === "GET") {
      return json({
        branches: [
          {
            id: "branch-076",
            restaurantId: "rest-076",
            restaurantName: "Arepas Tocancipá",
            establishmentName: "Arepas Tocancipá",
            name: "Sede Principal",
            addressLine: "Carrera 6 # 9-18",
            status: "ACTIVE",
            restaurantStatus: "ACTIVE",
          },
        ],
      });
    }

    if (pathname.endsWith("/orders/mine") && method === "GET") {
      return json({
        role: "RESTAURANT",
        orders: [
          {
            id: CANCELLED_ORDER_ID,
            referenceCode: "076CAN",
            status: "CANCELLED_ADMIN",
            cancelReasonCode: "COURIER_UNAVAILABLE",
            branchName: "Sede Principal",
            foodAmountCop: 32000,
            deliveryFeeCop: 6500,
            paymentMethod: "TRANSFER",
            customerName: "María Cancelada",
            dropoffAddress: "Calle 10 # 7-22, Tocancipá",
            createdAt: "2026-12-02T20:00:00.000Z",
          },
        ],
      });
    }

    if (pathname.endsWith(`/orders/${CANCELLED_ORDER_ID}`) && method === "GET") {
      options?.onDetailFetch?.();
      if (options?.missingDetailFields) {
        return json({
          id: CANCELLED_ORDER_ID,
          referenceCode: "076CAN",
          status: "CANCELLED_ADMIN",
          cancelReasonCode: "COURIER_UNAVAILABLE",
          foodAmountCop: null,
          deliveryFeeCop: null,
          paymentMethod: null,
          customerName: null,
          customerPhone: null,
          dropoffAddress: null,
        });
      }
      return json({
        id: CANCELLED_ORDER_ID,
        referenceCode: "076CAN",
        status: "CANCELLED_ADMIN",
        cancelReasonCode: "COURIER_UNAVAILABLE",
        foodAmountCop: 32000,
        deliveryFeeCop: 6500,
        paymentMethod: "TRANSFER",
        customerName: "María Cancelada",
        customerPhone: "+573007600088",
        dropoffAddress: "Calle 10 # 7-22, Tocancipá",
      });
    }

    if (pathname.includes("/events") && method === "GET") {
      return json({
        events: [
          {
            id: "ev-076-1",
            fromStatus: "AT_PICKUP",
            toStatus: "CANCELLED_ADMIN",
            actorKind: "ADMIN",
            createdAt: "2026-12-02T20:05:00.000Z",
          },
        ],
      });
    }

    return json({});
  });
}

test.describe("ORDEN 076 — Restaurante: aviso de cancelación por domiciliario no disponible y republicar", () => {
  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: muestra un solo aviso coherente en tarjeta y detalle (sin «Cancelado por operaciones»), oculta palabra suspendido y republica sin declaraciones marcadas`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      let detailFetches = 0;
      await setupRestaurantCancelMocks(page, {
        onDetailFetch: () => {
          detailFetches += 1;
        },
      });

      await page.goto("/restaurante/pedidos", { waitUntil: "domcontentloaded" });

      const card = page.getByTestId(`restaurant-order-card-${CANCELLED_ORDER_ID}`);
      await expect(card).toBeVisible();
      // ORDEN 076b: no mostrar el rótulo redundante «Cancelado por operaciones» encima del aviso
      await expect(card).not.toContainText("Cancelado por operaciones");

      const notice = page.getByTestId(`order-courier-unavailable-notice-${CANCELLED_ORDER_ID}`);
      await expect(notice).toBeVisible();
      await expect(notice).toContainText(
        "El domiciliario asignado ya no está disponible y cancelamos este pedido antes de la recogida. Puedes publicarlo de nuevo.",
      );

      // No se filtra la palabra «suspendido» ni datos internos
      const bodyText = ((await page.locator("body").textContent()) ?? "").toLowerCase();
      expect(bodyText).not.toContain("suspend");

      const republishBtn = page.getByTestId(`republish-order-btn-${CANCELLED_ORDER_ID}`);
      await expect(republishBtn).toBeVisible();
      await expect(republishBtn).toHaveText("Publicar de nuevo");
      const btnBox = await republishBtn.boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(btnBox?.width ?? 0).toBeGreaterThanOrEqual(44);

      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-076-restaurante-cancelado-${String(viewport.width)}px.png`);

      // Consultar detalle: muestra un solo mensaje coherente + botón «Publicar de nuevo»
      await page.getByRole("button", { name: "Consultar estado y eventos" }).click();
      const detailBanner = page.getByTestId("order-detail-banner");
      await expect(detailBanner).toBeVisible();
      await expect(detailBanner).not.toContainText("Cancelado por operaciones");

      const detailNotice = page.getByTestId("order-detail-courier-unavailable-notice");
      await expect(detailNotice).toBeVisible();
      await expect(detailNotice).toContainText(
        "El domiciliario asignado ya no está disponible y cancelamos este pedido antes de la recogida. Puedes publicarlo de nuevo.",
      );
      const detailRepublishBtn = page.getByTestId("order-detail-republish-btn");
      await expect(detailRepublishBtn).toBeVisible();
      await expect(detailRepublishBtn).toHaveText("Publicar de nuevo");

      // Clic en «Publicar de nuevo» -> llama GET /v1/orders/:id y abre /restaurante/nuevo-domicilio precargado
      await detailRepublishBtn.click();
      await expect(page).toHaveURL(/\/restaurante\/nuevo-domicilio/);
      expect(detailFetches).toBeGreaterThanOrEqual(1);

      await expect(page.getByTestId("republish-prefill-banner")).toBeVisible();
      await expect(page.locator("#rest-delivery-fee")).toHaveValue("6500");

      await page.getByTestId("wizard-step-2").click();
      await expect(page.locator("#rest-food-amount")).toHaveValue("32000");
      await expect(page.locator("#rest-payment-method")).toHaveValue("TRANSFER");

      await page.getByTestId("wizard-step-3").click();
      await expect(page.locator("#rest-customer-name")).toHaveValue("María Cancelada");
      await expect(page.locator("#rest-customer-phone")).toHaveValue("+573007600088");
      await expect(page.locator("#rest-dropoff-address")).toHaveValue("Calle 10 # 7-22, Tocancipá");
      // Declaración por pedido SIEMPRE sin marcar (ORDEN 041 + 059 + 076)
      await expect(page.getByTestId("customer-data-declaration-checkbox")).not.toBeChecked();
      await assertNoHorizontalOverflow(page, viewport.width);
    });
  }

  test("si faltan campos en GET /v1/orders/:id al republicar, deja esos campos vacíos sin error", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await setupRestaurantCancelMocks(page, { missingDetailFields: true });

    await page.goto("/restaurante/pedidos", { waitUntil: "domcontentloaded" });
    await page.getByTestId(`republish-order-btn-${CANCELLED_ORDER_ID}`).click();
    await expect(page).toHaveURL(/\/restaurante\/nuevo-domicilio/);

    await page.getByTestId("wizard-step-3").click();
    await expect(page.locator("#rest-customer-phone")).toHaveValue("");
    await expect(page.getByTestId("customer-data-declaration-checkbox")).not.toBeChecked();
  });
});

test.describe("ORDEN 076b — Portal cliente (/cliente/seguir): aviso de pedido cancelado", () => {
  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: al consultar un token cancelado muestra «Pedido cancelado. El restaurante te contactará.» sin datos del domiciliario ni desbordamiento`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        window.localStorage.setItem("domigoo.activeRole", "CLIENT");
      });

      await page.route("**/api/proxy/**", async (route) => {
        const reqUrl = new URL(route.request().url());
        const method = route.request().method();
        const pathname = reqUrl.pathname;
        const json = (body: unknown, status = 200) =>
          route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (reqUrl.pathname.endsWith("/legal-documents/current/ORDER_CONTACT_NOTICE"))
          return json(CONTACT_NOTICE_MOCK);
        if (reqUrl.pathname.endsWith("/legal-documents/current/TERMS_RESTAURANT"))
          return json(RESTAURANT_TERMS_MOCK);

        if (pathname.endsWith("/auth/me") && method === "GET") {
          return json({
            id: "user-client-076",
            email: "cliente-076@example.invalid",
            phoneE164: null,
            status: "ACTIVE",
            mustChangePassword: false,
          });
        }
        if (pathname.endsWith(`/tracking/${TRACKING_TOKEN}`) && method === "GET") {
          return json({
            referenceCode: "076TRK",
            status: "CANCELLED_ADMIN",
            cancelReasonCode: "COURIER_UNAVAILABLE",
            restaurantName: "Arepas Tocancipá",
            courierFirstName: null,
            events: [],
          });
        }
        return json({});
      });

      await page.goto("/cliente/seguir", { waitUntil: "domcontentloaded" });
      await page.locator("#client-tracking-input").fill(TRACKING_TOKEN);
      await page.getByRole("button", { name: "Consultar estado" }).click();

      const notice = page.getByTestId("client-tracking-cancelled-notice");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText("Pedido cancelado. El restaurante te contactará.");

      const bodyText = ((await page.locator("body").textContent()) ?? "").toLowerCase();
      expect(bodyText).not.toContain("domiciliario:");
      expect(bodyText).not.toContain("repartidor:");
      expect(bodyText).not.toContain("suspend");

      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-076b-cliente-seguir-cancelado-${String(viewport.width)}px.png`);
    });
  }
});

test.describe("ORDEN 076 — Seguimiento público (/tracking/[token]): pedido cancelado sin datos del domiciliario", () => {
  test.describe.configure({ mode: "serial" });

  let stubServer: http.Server | undefined;
  let webProcess: ChildProcess | undefined;
  let trackingBaseUrl = "";
  let stubRequests = 0;

  test.beforeAll(async () => {
    const explicitPortRaw = process.env["ORDEN_076_STUB_API_PORT"]?.trim();
    let requestedPort = 0;
    if (explicitPortRaw) {
      requestedPort = Number(explicitPortRaw);
      if (!Number.isInteger(requestedPort) || requestedPort <= 0 || requestedPort > 65535) {
        throw new Error(
          `ORDEN_076_STUB_API_PORT inválido (${explicitPortRaw}). Usa un puerto TCP válido (1-65535).`,
        );
      }
    }

    stubServer = http.createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url === `/v1/tracking/${TRACKING_TOKEN}`) {
        stubRequests += 1;
        send(200, {
          referenceCode: "076TRK",
          status: "CANCELLED_ADMIN",
          cancelReasonCode: "COURIER_UNAVAILABLE",
          restaurantName: "Arepas Tocancipá",
          courierFirstName: null,
          events: [
            {
              fromStatus: "ACCEPTED",
              toStatus: "AT_PICKUP",
              createdAt: "2026-12-02T20:01:00.000Z",
            },
            {
              fromStatus: "AT_PICKUP",
              toStatus: "CANCELLED_ADMIN",
              createdAt: "2026-12-02T20:05:00.000Z",
            },
          ],
        });
        return;
      }
      if (url === "/v1/legal/documents") {
        send(200, { documents: [] });
        return;
      }
      send(404, { message: "No encontrado" });
    });

    const boundStubPort = await new Promise<number>((resolve, reject) => {
      stubServer?.once("error", (err) => {
        reject(
          new Error(
            `No se pudo iniciar el stub de seguimiento de ORDEN 076 en 127.0.0.1:${String(requestedPort)} (${err.message}).`,
          ),
        );
      });
      stubServer?.listen(requestedPort, "127.0.0.1", () => {
        const addr = stubServer?.address();
        if (addr === null || addr === undefined || typeof addr === "string") {
          reject(new Error("No se pudo obtener el puerto del stub de seguimiento de ORDEN 076."));
          return;
        }
        resolve(addr.port);
      });
    });

    if (explicitPortRaw) {
      // El llamador ya apuntó el servidor web a ORDEN_076_STUB_API_PORT.
      trackingBaseUrl = "";
      return;
    }

    // Sin ORDEN_076_STUB_API_PORT: arrancamos una instancia autocontenida de `next start`
    // en un puerto libre apuntando al stub efímero (sin skip silencioso y sin chocar con CI).
    const webPort = await reserveEphemeralPort();
    const nextBin = path.join(process.cwd(), "node_modules", ".bin", "next");
    webProcess = spawn(nextBin, ["start", "-H", "127.0.0.1", "-p", String(webPort)], {
      cwd: process.cwd(),
      env: {
        ...process.env,
        API_BASE_URL: `http://127.0.0.1:${String(boundStubPort)}`,
      },
      stdio: "ignore",
    });
    trackingBaseUrl = `http://127.0.0.1:${String(webPort)}`;
    await waitForHttpReady(`${trackingBaseUrl}/tracking/${TRACKING_TOKEN}`);
  });

  test.afterAll(async () => {
    if (webProcess && webProcess.exitCode === null) {
      webProcess.kill("SIGTERM");
      await new Promise<void>((resolve) => {
        const timer = setTimeout(() => {
          webProcess?.kill("SIGKILL");
          resolve();
        }, 3000);
        webProcess?.once("exit", () => {
          clearTimeout(timer);
          resolve();
        });
      });
    }
    await new Promise<void>((resolve) => {
      if (!stubServer) {
        resolve();
        return;
      }
      stubServer.close(() => {
        resolve();
      });
    });
  });

  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: muestra «Pedido cancelado. El restaurante te contactará.» sin datos del domiciliario ni desbordamiento`, async ({
      page,
    }) => {
      const beforeCount = stubRequests;
      await page.setViewportSize(viewport);
      await page.goto(`${trackingBaseUrl}/tracking/${TRACKING_TOKEN}`, {
        waitUntil: "domcontentloaded",
      });

      expect(
        stubRequests,
        "El servidor web no consultó el stub de seguimiento de ORDEN 076.",
      ).toBeGreaterThan(beforeCount);

      const notice = page.getByTestId("tracking-cancelled-notice");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText("Pedido cancelado. El restaurante te contactará.");

      const bodyText = ((await page.locator("body").textContent()) ?? "").toLowerCase();
      expect(bodyText).not.toContain("domiciliario:");
      expect(bodyText).not.toContain("repartidor:");
      expect(bodyText).not.toContain("suspend");

      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-076-tracking-cancelado-${String(viewport.width)}px.png`);
    });
  }
});
