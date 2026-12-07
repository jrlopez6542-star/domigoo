import { CONTACT_NOTICE_MOCK, RESTAURANT_TERMS_MOCK } from "./contact-fixture";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_059_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-059");

const SEARCH_ORDER_ID = "ord-059-seeking";
const EXPIRED_ORDER_ID = "ord-059-expired";

type MockSearchOrder = {
  status: string;
  pickupPin?: string;
  search?: {
    wave: number;
    maxWaves: number;
    currentRadiusMeters: number;
    nextWaveAt: string | null;
    expiresAt: string | null;
    offersPending: number;
  };
};

async function setupOrden059Mocks(
  page: Page,
  options: {
    getSearchOrder: () => MockSearchOrder;
    includeExpiredOrder?: boolean;
    expiredDetailMissingFields?: boolean;
    onPublish?: (body: unknown) => void;
    onCancel?: (orderId: string, body: unknown) => void;
    onExpiredDetailFetch?: () => void;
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
        id: "user-rest-059",
        email: "restaurante-059@example.invalid",
        phoneE164: null,
        status: "ACTIVE",
        mustChangePassword: false,
      });
    }

    if (pathname.endsWith("/branches/mine") && method === "GET") {
      return json({
        branches: [
          {
            id: "branch-059",
            restaurantId: "rest-059",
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

    if (pathname.endsWith("/site"))
      return json({ branchId: "branch-059", longitude: -73.9125, latitude: 4.9652 });
    if (pathname.endsWith("/tariffs/quote") && method === "POST") {
      return json({ deliveryFeeCop: 6000, distanceMeters: 1600 });
    }

    if (pathname.endsWith("/orders") && method === "POST") {
      return json({ id: SEARCH_ORDER_ID, status: "DRAFT" }, 201);
    }

    if (pathname.endsWith(`/orders/${SEARCH_ORDER_ID}/publish`) && method === "POST") {
      options.onPublish?.(route.request().postDataJSON());
      const state = options.getSearchOrder();
      return json(
        {
          id: SEARCH_ORDER_ID,
          status: state.status,
          deliveryFeeCop: 6500,
          offers: [],
          ...(state.search ? { search: state.search } : {}),
        },
        201,
      );
    }

    if (pathname.endsWith("/orders/mine") && method === "GET") {
      const state = options.getSearchOrder();
      const orders: Record<string, unknown>[] = [
        {
          id: SEARCH_ORDER_ID,
          referenceCode: "059BUS",
          status: state.status,
          branchName: "Sede Principal",
          foodAmountCop: 28000,
          deliveryFeeCop: 6500,
          paymentMethod: "CASH",
          customerName: "Cliente Oleada",
          dropoffAddress: "Calle 8 # 4-22, Tocancipá",
          ...(state.pickupPin ? { pickupPin: state.pickupPin } : {}),
          ...(state.status === "SEEKING_COURIER" && state.search ? { search: state.search } : {}),
          createdAt: "2026-12-02T20:00:00.000Z",
        },
      ];
      if (options.includeExpiredOrder) {
        orders.push({
          id: EXPIRED_ORDER_ID,
          referenceCode: "059VEN",
          status: "EXPIRED",
          branchName: "Sede Principal",
          foodAmountCop: 31000,
          deliveryFeeCop: 7000,
          paymentMethod: "TRANSFER",
          customerName: "Laura Vencida",
          dropoffAddress: "Carrera 4 # 11-15, Tocancipá",
          createdAt: "2026-12-02T19:30:00.000Z",
        });
      }
      return json({ role: "RESTAURANT", orders });
    }

    if (pathname.endsWith(`/orders/${SEARCH_ORDER_ID}`) && method === "GET") {
      const state = options.getSearchOrder();
      return json({
        id: SEARCH_ORDER_ID,
        referenceCode: "059BUS",
        status: state.status,
        foodAmountCop: 28000,
        deliveryFeeCop: 6500,
        paymentMethod: "CASH",
        customerName: "Cliente Oleada",
        customerPhone: "+573005900001",
        dropoffAddress: "Calle 8 # 4-22, Tocancipá",
        ...(state.pickupPin ? { pickupPin: state.pickupPin } : {}),
        ...(state.status === "SEEKING_COURIER" && state.search ? { search: state.search } : {}),
      });
    }

    if (pathname.endsWith(`/orders/${EXPIRED_ORDER_ID}`) && method === "GET") {
      options.onExpiredDetailFetch?.();
      if (options.expiredDetailMissingFields) {
        return json({
          id: EXPIRED_ORDER_ID,
          referenceCode: "059VEN",
          status: "EXPIRED",
          foodAmountCop: null,
          deliveryFeeCop: null,
          paymentMethod: null,
          customerName: null,
          customerPhone: null,
          dropoffAddress: null,
        });
      }
      return json({
        id: EXPIRED_ORDER_ID,
        referenceCode: "059VEN",
        status: "EXPIRED",
        foodAmountCop: 31000,
        deliveryFeeCop: 7000,
        paymentMethod: "TRANSFER",
        customerName: "Laura Vencida",
        customerPhone: "+573005900099",
        dropoffAddress: "Carrera 4 # 11-15, Tocancipá",
      });
    }

    if (pathname.includes("/events") && method === "GET") {
      return json({ events: [] });
    }

    if (pathname.endsWith(`/orders/${SEARCH_ORDER_ID}/cancel`) && method === "POST") {
      options.onCancel?.(SEARCH_ORDER_ID, route.request().postDataJSON());
      return json({ status: "CANCELLED_RESTAURANT" }, 201);
    }

    return json({});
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

test.describe("ORDEN 059 — Restaurante: buscando domiciliario por oleadas y republicar vencido", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`a ${String(viewport.width)}px: publicar sin candidatos lleva a Pedidos, muestra oleadas/cuenta regresiva/cancelar, cambia a ACCEPTED y republica EXPIRED sin declaraciones marcadas`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      // 2026-12-02T20:00:00Z = 15:00 hora de Colombia
      await page.clock.install({ time: new Date("2026-12-02T20:00:00.000Z") });

      let searchOrder: MockSearchOrder = {
        status: "SEEKING_COURIER",
        search: {
          wave: 1,
          maxWaves: 5,
          currentRadiusMeters: 5000,
          nextWaveAt: "2026-12-02T20:03:00.000Z",
          expiresAt: "2026-12-02T20:15:00.000Z",
          offersPending: 0,
        },
      };
      let publishCalls = 0;
      let expiredDetailCalls = 0;

      await setupOrden059Mocks(page, {
        getSearchOrder: () => searchOrder,
        includeExpiredOrder: true,
        onPublish: () => {
          publishCalls += 1;
        },
        onExpiredDetailFetch: () => {
          expiredDetailCalls += 1;
        },
      });

      // 1) Paso de publicación: texto de ayuda sin cifras inventadas y navegación a Pedidos
      await page.goto("/restaurante/nuevo-domicilio", { waitUntil: "domcontentloaded" });
      await page.getByLabel("Pega las coordenadas de Google Maps").fill("4.9701, -73.9180");
      await page.getByRole("button", { name: "Ubicar coordenadas" }).click();
      await page.getByRole("button", { name: "Confirmar ubicación" }).click();
      await page.getByTestId("wizard-step-2").click();
      await page.getByRole("button", { name: "Crear borrador" }).click();
      await expect(page.getByText("Borrador creado.")).toBeVisible();

      await page.getByTestId("wizard-step-3").click();
      const openHelp = page.getByTestId("open-publish-help");
      await expect(openHelp).toHaveText(
        "Si no hay domiciliarios cerca en este momento, seguiremos buscando por unos minutos.",
      );

      await page.locator("#rest-customer-name").fill("Cliente Oleada");
      await page.locator("#rest-customer-phone").fill("+573005900001");
      await page.locator("#rest-dropoff-address").fill("Calle 8 # 4-22, Tocancipá");
      await page.getByTestId("customer-data-declaration-checkbox").check();
      await page.getByRole("button", { name: "Publicar domicilio" }).click();

      await expect.poll(() => publishCalls).toBe(1);
      await expect(page).toHaveURL(/\/restaurante\/pedidos$/);

      // 2) Tarjeta SEEKING_COURIER con 0 ofertas + cuenta regresiva local + botón Cancelar pedido >= 44x44
      const searchPanel = page.getByTestId(`order-search-panel-${SEARCH_ORDER_ID}`);
      await expect(searchPanel).toBeVisible();
      await expect(searchPanel).not.toHaveAttribute("aria-live");
      await expect(page.getByTestId(`order-search-summary-${SEARCH_ORDER_ID}`)).toHaveText(
        /^Buscando domiciliario… búsqueda 1 de 5 · radio 5,0 km · próxima búsqueda en 0[23]:\d{2} · vence a las 15:15 \(hora de Colombia\)$/,
      );
      await expect(page.getByTestId(`order-search-offers-${SEARCH_ORDER_ID}`)).toHaveText(
        "Todavía no hay domiciliarios disponibles cerca; seguiremos buscando hasta las 15:15.",
      );

      const cancelBtn = page.getByTestId(`cancel-order-btn-${SEARCH_ORDER_ID}`);
      await expect(cancelBtn).toBeVisible();
      const cancelBox = await cancelBtn.boundingBox();
      if (cancelBox === null) {
        throw new Error("El botón Cancelar pedido no tiene caja visible");
      }
      expect(cancelBox.height).toBeGreaterThanOrEqual(44);
      expect(cancelBox.width).toBeGreaterThanOrEqual(44);

      // Verifica que la cuenta regresiva local baja sin spammear aria-live
      const initialSummary =
        (await page.getByTestId(`order-search-summary-${SEARCH_ORDER_ID}`).textContent()) ?? "";
      await page.clock.runFor(5_000);
      const after5sSummary =
        (await page.getByTestId(`order-search-summary-${SEARCH_ORDER_ID}`).textContent()) ?? "";
      expect(after5sSummary).not.toBe(initialSummary);
      await expect(page.getByTestId("orders-status-live-region")).toHaveText("");

      // Captura tarjeta buscando domiciliario (sin ofertas, oleada 1)
      await assertNoHorizontalOverflow(page, viewport.width);
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SHOTS_DIR, `orden-059-buscando-${String(viewport.width)}px.png`),
        fullPage: false,
      });

      // 3) Sondeo avanza a oleada 2 con 2 ofertas pendientes -> aria-live anuncia el cambio de oleada
      searchOrder = {
        status: "SEEKING_COURIER",
        search: {
          wave: 2,
          maxWaves: 5,
          currentRadiusMeters: 6500,
          nextWaveAt: "2026-12-02T20:06:00.000Z",
          expiresAt: "2026-12-02T20:15:00.000Z",
          offersPending: 2,
        },
      };
      await page.clock.runFor(15_100);
      await expect(page.getByTestId(`order-search-summary-${SEARCH_ORDER_ID}`)).toContainText(
        "búsqueda 2 de 5 · radio 6,5 km",
      );
      await expect(page.getByTestId(`order-search-offers-${SEARCH_ORDER_ID}`)).toHaveText(
        "Hay 2 ofertas pendientes de respuesta",
      );
      await expect(page.getByTestId("orders-status-live-region")).toContainText(
        "Pedido 059BUS: búsqueda 2 de 5, radio 6,5 km",
      );

      // 4) Sondeo cambia a ACCEPTED -> desaparece panel de búsqueda y muestra PIN de recogida
      searchOrder = {
        status: "ACCEPTED",
        pickupPin: "741852",
      };
      await page.clock.runFor(15_100);
      await expect(page.getByTestId(`order-search-panel-${SEARCH_ORDER_ID}`)).toHaveCount(0);
      await expect(page.getByTestId(`restaurant-order-card-${SEARCH_ORDER_ID}`)).toContainText(
        "Domiciliario asignado",
      );
      await expect(page.getByTestId(`restaurant-order-card-${SEARCH_ORDER_ID}`)).toContainText(
        "PIN recogida: 741852",
      );

      // 5) Tarjeta EXPIRED: aviso «Nadie aceptó este pedido.» y botón «Publicar de nuevo» (>= 44x44)
      const expiredCard = page.getByTestId(`restaurant-order-card-${EXPIRED_ORDER_ID}`);
      await expiredCard.scrollIntoViewIfNeeded();
      await expect(page.getByTestId(`order-expired-notice-${EXPIRED_ORDER_ID}`)).toHaveText(
        "Nadie aceptó este pedido.",
      );
      const republishBtn = page.getByTestId(`republish-order-btn-${EXPIRED_ORDER_ID}`);
      await expect(republishBtn).toBeVisible();
      const republishBox = await republishBtn.boundingBox();
      if (republishBox === null) {
        throw new Error("El botón Publicar de nuevo no tiene caja visible");
      }
      expect(republishBox.height).toBeGreaterThanOrEqual(44);
      expect(republishBox.width).toBeGreaterThanOrEqual(44);

      await assertNoHorizontalOverflow(page, viewport.width);
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SHOTS_DIR, `orden-059-vencido-${String(viewport.width)}px.png`),
        fullPage: false,
      });

      // 6) Clic en «Publicar de nuevo» -> GET orders/:id + precarga en Nuevo domicilio sin declaraciones marcadas
      await republishBtn.click();
      await expect.poll(() => expiredDetailCalls).toBe(1);
      await expect(page).toHaveURL(/\/restaurante\/nuevo-domicilio$/);
      await expect(page.getByTestId("republish-prefill-banner")).toBeVisible();
      await expect(page.locator("#rest-delivery-fee")).toHaveValue("7000");

      await page.getByTestId("wizard-step-2").click();
      await expect(page.locator("#rest-food-amount")).toHaveValue("31000");
      await expect(page.locator("#rest-payment-method")).toHaveValue("TRANSFER");

      await page.getByTestId("wizard-step-3").click();
      await expect(page.locator("#rest-customer-name")).toHaveValue("Laura Vencida");
      await expect(page.locator("#rest-customer-phone")).toHaveValue("+573005900099");
      await expect(page.locator("#rest-dropoff-address")).toHaveValue(
        "Carrera 4 # 11-15, Tocancipá",
      );
      // ORDEN 041: la declaración por pedido debe quedar SIN marcar
      await expect(page.getByTestId("customer-data-declaration-checkbox")).not.toBeChecked();
      await assertNoHorizontalOverflow(page, viewport.width);
    });
  }

  test("cancelar pedido en SEEKING_COURIER reutiliza motivo existente y republicar con datos faltantes queda vacío sin error", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let cancelledReason = "";
    let searchOrder: MockSearchOrder = {
      status: "SEEKING_COURIER",
      search: {
        wave: 5,
        maxWaves: 5,
        currentRadiusMeters: 8000,
        nextWaveAt: null,
        expiresAt: "2026-12-02T20:15:00.000Z",
        offersPending: 1,
      },
    };

    await setupOrden059Mocks(page, {
      getSearchOrder: () => searchOrder,
      includeExpiredOrder: true,
      expiredDetailMissingFields: true,
      onCancel: (_orderId, body) => {
        cancelledReason = (body as { reason?: string }).reason ?? "";
        searchOrder = { status: "CANCELLED_RESTAURANT" };
      },
    });

    await page.goto("/restaurante/pedidos", { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId(`order-search-summary-${SEARCH_ORDER_ID}`)).toContainText(
      "búsqueda 5 de 5 (última búsqueda) · radio 8,0 km",
    );
    await expect(page.getByTestId(`order-search-offers-${SEARCH_ORDER_ID}`)).toHaveText(
      "Hay 1 oferta pendiente de respuesta",
    );

    await page.getByTestId(`cancel-order-btn-${SEARCH_ORDER_ID}`).click();
    await page.locator(`#cancel-reason-${SEARCH_ORDER_ID}`).fill("Cliente canceló por demora");
    await page.getByTestId(`confirm-cancel-btn-${SEARCH_ORDER_ID}`).click();
    await expect.poll(() => cancelledReason).toBe("Cliente canceló por demora");
    await expect(page.getByTestId(`order-search-panel-${SEARCH_ORDER_ID}`)).toHaveCount(0);

    // Republicar pedido vencido cuando GET orders/:id devuelve campos nulos -> no lanza error
    await page.getByTestId(`republish-order-btn-${EXPIRED_ORDER_ID}`).click();
    await expect(page).toHaveURL(/\/restaurante\/nuevo-domicilio$/);
    await page.getByTestId("wizard-step-3").click();
    await expect(page.locator("#rest-customer-phone")).toHaveValue("");
    await expect(page.getByTestId("customer-data-declaration-checkbox")).not.toBeChecked();
  });
});
