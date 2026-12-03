import http from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_076_SHOTS_DIR"] ??
  "/home/antigravity/.gemini/jetski/brain/v1/default/jetski_remote_agents_3p_devbox/c1526502-fd9a-444a-8116-357470842a52";
const STUB_PORT = Number(process.env["ORDEN_076_STUB_API_PORT"] ?? "0");

const CANCELLED_ORDER_ID = "ord-076-cancelled";
const TRACKING_TOKEN = "trk_076_cancelado_ficticio";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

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
    test(`a ${String(viewport.width)}px: muestra aviso exacto en tarjeta y detalle, oculta palabra suspendido y republica con declaraciones sin marcar`, async ({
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
      await page.screenshot({
        path: path.join(
          SHOTS_DIR,
          `orden-076-restaurante-cancelado-${String(viewport.width)}px.png`,
        ),
        fullPage: true,
      });

      // Consultar detalle: también aparece el aviso y el botón «Publicar de nuevo»
      await page.getByRole("button", { name: "Consultar estado y eventos" }).click();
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

test.describe("ORDEN 076 — Seguimiento público: pedido cancelado sin datos del domiciliario", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(
    STUB_PORT === 0,
    "Requiere ORDEN_076_STUB_API_PORT y el servidor web apuntando a esa API",
  );

  let server: http.Server | undefined;

  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url === `/v1/tracking/${TRACKING_TOKEN}`) {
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
    await new Promise<void>((resolve) => {
      server?.listen(STUB_PORT, "127.0.0.1", () => {
        resolve();
      });
    });
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (!server) {
        resolve();
        return;
      }
      server.close(() => {
        resolve();
      });
    });
  });

  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: muestra «Pedido cancelado. El restaurante te contactará.» sin datos del domiciliario ni desbordamiento`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto(`/tracking/${TRACKING_TOKEN}`, { waitUntil: "domcontentloaded" });

      const notice = page.getByTestId("tracking-cancelled-notice");
      await expect(notice).toBeVisible();
      await expect(notice).toHaveText("Pedido cancelado. El restaurante te contactará.");

      const bodyText = ((await page.locator("body").textContent()) ?? "").toLowerCase();
      expect(bodyText).not.toContain("domiciliario:");
      expect(bodyText).not.toContain("repartidor:");
      expect(bodyText).not.toContain("suspend");

      await assertNoHorizontalOverflow(page, viewport.width);
      await page.screenshot({
        path: path.join(SHOTS_DIR, `orden-076-tracking-cancelado-${String(viewport.width)}px.png`),
        fullPage: true,
      });
    });
  }
});
