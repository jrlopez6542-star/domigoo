import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_056_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-056");

type MockCourierOrder = {
  id: string;
  referenceCode: string;
  status: string;
  restaurantName?: string | null | undefined;
  branchName?: string | null | undefined;
  pickupAddress?: string | null | undefined;
  restaurantPhone?: string | null | undefined;
  pickupLongitude?: number | null | undefined;
  pickupLatitude?: number | null | undefined;
  deliveryFeeCop?: number | undefined;
  customerName?: string | null | undefined;
  customerPhone?: string | null | undefined;
  dropoffAddress?: string | null | undefined;
  dropoffLongitude?: number | null | undefined;
  dropoffLatitude?: number | null | undefined;
};

const BASE_ACTIVE_ORDER: MockCourierOrder = {
  id: "56565656-5656-4565-8565-565656565656",
  referenceCode: "DMG-056",
  status: "ACCEPTED",
  restaurantName: "Asadero Tocancipá",
  branchName: "Sede Centro",
  pickupAddress: "Cra 4 # 10-20, Tocancipá",
  restaurantPhone: "+57 300 999-0056",
  pickupLongitude: -73.9132,
  pickupLatitude: 4.9655,
  deliveryFeeCop: 6500,
  customerName: "Camila Ficticia",
  customerPhone: "+57 310 555-0056",
  dropoffAddress: "Vereda Canavita Km 2",
  dropoffLongitude: -73.9185,
  dropoffLatitude: 4.9712,
};

async function setupCourierSessionMocks(
  page: Page,
  options: {
    getOrder: () => MockCourierOrder | null;
    onCancel?: (body: { reason?: string }) => { status: number; body: Record<string, unknown> };
  },
) {
  await page.addInitScript(() => {
    window.localStorage.setItem("domigoo.activeRole", "COURIER");
  });

  await page.route("**/api/proxy/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const method = route.request().method();
    const pathname = reqUrl.pathname;

    if (pathname.endsWith("/auth/me") && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "u-courier-056",
          email: "domiciliario-056@example.invalid",
          phoneE164: "+573001110056",
          status: "ACTIVE",
          mustChangePassword: false,
        }),
      });
      return;
    }

    if (pathname.endsWith("/couriers/me") && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: "cour-056",
          status: "APPROVED",
          firstName: "Carlos",
          lastName: "Domiciliario",
        }),
      });
      return;
    }

    if (pathname.endsWith("/couriers/assignment-policy") && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ published: false }),
      });
      return;
    }

    if (pathname.endsWith("/offers/available") && method === "GET") {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          offers: [
            {
              offerId: "off-next-056",
              orderId: "ord-next-056",
              referenceCode: "DMG-NEXT",
              restaurantName: "Pizzería Parque",
              branchName: "Principal",
              pickupAddress: "Calle 8 # 5-12",
              dropoffAddress: "Barrio San Javier",
              deliveryFeeCop: 7000,
              expiresAt: "2026-12-02T23:59:00.000Z",
            },
          ],
        }),
      });
      return;
    }

    if (pathname.endsWith("/orders/mine") && method === "GET") {
      const active = options.getOrder();
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          role: "COURIER",
          orders: active ? [active] : [],
        }),
      });
      return;
    }

    if (pathname.includes("/orders/") && pathname.endsWith("/cancel") && method === "POST") {
      const payload = (route.request().postDataJSON() ?? {}) as { reason?: string };
      const outcome = options.onCancel
        ? options.onCancel(payload)
        : { status: 201, body: { status: "CANCELLED_COURIER" } };
      await route.fulfill({
        status: outcome.status,
        contentType: "application/json",
        body: JSON.stringify(outcome.body),
      });
      return;
    }

    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({}),
    });
  });
}

test.describe("ORDEN 056 — Domiciliario web: recogida, llamar/WhatsApp, Cómo llegar y cancelar", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`entrega en ACCEPTED a ${String(viewport.width)}px: bloques Recoger/Entregar, 6 enlaces, objetivos >=44px y cero desborde`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await setupCourierSessionMocks(page, { getOrder: () => BASE_ACTIVE_ORDER });

      await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });

      const activeCard = page.getByTestId("courier-active-order-card");
      await expect(activeCard).toBeVisible();
      await expect(page.getByTestId("courier-pickup-block")).toContainText(
        "Asadero Tocancipá · Sede Centro",
      );
      await expect(page.getByTestId("courier-pickup-block")).toContainText(
        "Cra 4 # 10-20, Tocancipá",
      );
      await expect(page.getByTestId("courier-dropoff-block")).toContainText("Vereda Canavita Km 2");

      const expectedWaText = encodeURIComponent(
        "Hola, soy el domiciliario de DOMIGOO del pedido DMG-056",
      );
      const callRest = page.getByTestId("courier-call-restaurant");
      const waRest = page.getByTestId("courier-whatsapp-restaurant");
      const mapsPickup = page.getByTestId("courier-maps-pickup");
      const callCust = page.getByTestId("courier-call-customer");
      const waCust = page.getByTestId("courier-whatsapp-customer");
      const mapsDropoff = page.getByTestId("courier-maps-dropoff");
      const cancelToggle = page.getByTestId("courier-cancel-toggle");

      await expect(callRest).toHaveAttribute("href", "tel:+573009990056");
      await expect(waRest).toHaveAttribute(
        "href",
        `https://wa.me/573009990056?text=${expectedWaText}`,
      );
      await expect(waRest).toHaveAttribute("target", "_blank");
      await expect(waRest).toHaveAttribute("rel", "noopener noreferrer");

      await expect(mapsPickup).toHaveAttribute(
        "href",
        "https://www.google.com/maps/dir/?api=1&destination=4.9655,-73.9132&travelmode=driving",
      );
      await expect(mapsPickup).toHaveAttribute("target", "_blank");
      await expect(mapsPickup).toHaveAttribute("rel", "noopener noreferrer");

      await expect(callCust).toHaveAttribute("href", "tel:+573105550056");
      await expect(waCust).toHaveAttribute(
        "href",
        `https://wa.me/573105550056?text=${expectedWaText}`,
      );
      await expect(mapsDropoff).toHaveAttribute(
        "href",
        "https://www.google.com/maps/dir/?api=1&destination=4.9712,-73.9185&travelmode=driving",
      );
      await expect(cancelToggle).toBeVisible();

      // Verificar objetivos táctiles >= 44x44 px y cero desborde horizontal
      for (const control of [
        callRest,
        waRest,
        mapsPickup,
        callCust,
        waCust,
        mapsDropoff,
        cancelToggle,
      ]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        if (!box) {
          throw new Error("Control sin boundingBox");
        }
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SHOTS_DIR, `orden-056-entrega-${String(viewport.width)}px.png`),
        fullPage: true,
      });

      // Verificar que también aparece la tarjeta del pedido activo en Inicio (/domiciliario)
      await page.goto("/domiciliario", { waitUntil: "networkidle" });
      await expect(page.getByTestId("courier-home-active-order-card")).toBeVisible();
      await expect(page.getByTestId("courier-call-restaurant")).toBeVisible();
      await expect(page.getByTestId("courier-maps-dropoff")).toBeVisible();
      const homeOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(homeOverflow).toBeLessThanOrEqual(0);
    });
  }

  test("en PICKED_UP desaparecen botones del restaurante y cancelar, pero siguen los del cliente y entrega", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    const pickedUpOrder: MockCourierOrder = {
      id: BASE_ACTIVE_ORDER.id,
      referenceCode: BASE_ACTIVE_ORDER.referenceCode,
      status: "PICKED_UP",
      restaurantName: BASE_ACTIVE_ORDER.restaurantName,
      branchName: BASE_ACTIVE_ORDER.branchName,
      pickupAddress: BASE_ACTIVE_ORDER.pickupAddress,
      deliveryFeeCop: BASE_ACTIVE_ORDER.deliveryFeeCop,
      customerName: BASE_ACTIVE_ORDER.customerName,
      customerPhone: BASE_ACTIVE_ORDER.customerPhone,
      dropoffAddress: BASE_ACTIVE_ORDER.dropoffAddress,
      dropoffLongitude: BASE_ACTIVE_ORDER.dropoffLongitude,
      dropoffLatitude: BASE_ACTIVE_ORDER.dropoffLatitude,
    };

    await setupCourierSessionMocks(page, { getOrder: () => pickedUpOrder });
    await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });

    await expect(page.getByTestId("courier-call-restaurant")).toHaveCount(0);
    await expect(page.getByTestId("courier-whatsapp-restaurant")).toHaveCount(0);
    await expect(page.getByTestId("courier-maps-pickup")).toHaveCount(0);
    await expect(page.getByTestId("courier-cancel-section")).toHaveCount(0);

    await expect(page.getByTestId("courier-call-customer")).toBeVisible();
    await expect(page.getByTestId("courier-whatsapp-customer")).toBeVisible();
    await expect(page.getByTestId("courier-maps-dropoff")).toBeVisible();
  });

  test("si faltan teléfonos o coordenadas los botones no aparecen y se explica sin inventar datos", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    const sparseOrder: MockCourierOrder = {
      id: BASE_ACTIVE_ORDER.id,
      referenceCode: "DMG-SIN-DATOS",
      status: "ACCEPTED",
      restaurantName: "Cafetería Parque",
      branchName: "Única",
      pickupAddress: "Calle 5 # 3-10",
      restaurantPhone: "sin-numero",
      dropoffAddress: "Barrio La Estación",
      customerPhone: null,
    };

    await setupCourierSessionMocks(page, { getOrder: () => sparseOrder });
    await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });

    await expect(page.getByTestId("courier-call-restaurant")).toHaveCount(0);
    await expect(page.getByTestId("courier-whatsapp-restaurant")).toHaveCount(0);
    await expect(page.getByTestId("courier-maps-pickup")).toHaveCount(0);
    await expect(page.getByTestId("courier-call-customer")).toHaveCount(0);
    await expect(page.getByTestId("courier-whatsapp-customer")).toHaveCount(0);
    await expect(page.getByTestId("courier-maps-dropoff")).toHaveCount(0);

    await expect(page.getByTestId("courier-restaurant-phone-unavailable")).toBeVisible();
    await expect(page.getByTestId("courier-customer-phone-unavailable")).toBeVisible();
  });

  test("cancelar antes de recoger exige motivo, llama POST orders/:id/cancel y vuelve a ofertas con aviso exacto", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    let currentOrder: MockCourierOrder | null = { ...BASE_ACTIVE_ORDER };
    let sentReason = "";

    await setupCourierSessionMocks(page, {
      getOrder: () => currentOrder,
      onCancel: (body) => {
        sentReason = body.reason ?? "";
        currentOrder = null;
        return { status: 201, body: { status: "CANCELLED_COURIER" } };
      },
    });

    await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });
    await page.getByTestId("courier-cancel-toggle").click();
    await expect(page.getByTestId("courier-cancel-form")).toBeVisible();

    // Captura del diálogo/formulario de cancelación a 390px
    mkdirSync(SHOTS_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOTS_DIR, "orden-056-cancelar-390px.png"),
      fullPage: true,
    });

    // Sin motivo no envía
    await page.getByTestId("courier-cancel-confirm").click();
    await expect(page.getByText("Escribe un motivo breve para soltar el pedido.")).toBeVisible();
    expect(sentReason).toBe("");

    // Con motivo válido confirma y vuelve a la lista de ofertas
    await page.locator("#courier-cancel-reason").fill("Se pinchó la moto cerca del parque");
    await page.getByTestId("courier-cancel-confirm").click();

    await expect(page).toHaveURL(/\/domiciliario$/);
    await expect(page.getByRole("status")).toContainText(
      "Soltaste el pedido. El restaurante será avisado.",
    );
    await expect(page.getByTestId("courier-offers-section")).toBeVisible();
    expect(sentReason).toBe("Se pinchó la moto cerca del parque");
  });

  test("si POST orders/:id/cancel responde 422 muestra aviso comprensible sin romper la pantalla", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await setupCourierSessionMocks(page, {
      getOrder: () => BASE_ACTIVE_ORDER,
      onCancel: () => ({
        status: 422,
        body: { message: "No se puede cancelar el pedido en este estado" },
      }),
    });

    await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });
    await page.getByTestId("courier-cancel-toggle").click();
    await page.locator("#courier-cancel-reason").fill("Intento tardío");
    await page.getByTestId("courier-cancel-confirm").click();

    await expect(page.getByRole("alert").first()).toContainText(
      "Ya recogiste el pedido; no se puede cancelar. Si hay un problema, repórtalo.",
    );
    await expect(page.getByTestId("courier-active-order-card")).toBeVisible();
  });
});
