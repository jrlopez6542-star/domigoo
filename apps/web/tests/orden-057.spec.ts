import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_057_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-057");

const ORDER_ID = "ord-057-active";

type OrderState = {
  status: string;
  pickupPin?: string;
};

async function setupRestaurantMocks(
  page: Page,
  options: {
    getOrderState: () => OrderState;
    shouldFailOrdersMine?: () => boolean;
    onOrdersMine?: () => void;
    onOrderDetail?: () => void;
    onCreateTracking?: () => { token: string; expiresAt: string };
    onRevokeTracking?: () => void;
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
        id: "user-rest-057",
        email: "restaurante-057@example.invalid",
        phoneE164: null,
        status: "ACTIVE",
        mustChangePassword: false,
      });
    }

    if (pathname.endsWith("/branches/mine") && method === "GET") {
      return json({
        branches: [
          {
            id: "branch-057",
            restaurantId: "rest-057",
            restaurantName: "Asadero Tocancipá",
            establishmentName: "Asadero Tocancipá",
            name: "Sede Centro",
            addressLine: "Calle 5 # 6-10",
            status: "ACTIVE",
            restaurantStatus: "ACTIVE",
          },
        ],
      });
    }

    if (pathname.endsWith("/orders/mine") && method === "GET") {
      options.onOrdersMine?.();
      if (options.shouldFailOrdersMine?.()) {
        return json({ message: "Error temporal" }, 503);
      }
      const state = options.getOrderState();
      return json({
        role: "RESTAURANT",
        orders: [
          {
            id: ORDER_ID,
            referenceCode: "057A",
            status: state.status,
            branchName: "Sede Centro",
            foodAmountCop: 32000,
            deliveryFeeCop: 6000,
            paymentMethod: "CASH",
            customerName: "Cliente Ficticio",
            dropoffAddress: "Calle 8 # 4-20",
            ...(state.pickupPin ? { pickupPin: state.pickupPin } : {}),
            createdAt: "2026-12-02T15:00:00.000Z",
          },
        ],
      });
    }

    if (pathname.endsWith(`/orders/${ORDER_ID}`) && method === "GET") {
      options.onOrderDetail?.();
      const state = options.getOrderState();
      return json({
        id: ORDER_ID,
        referenceCode: "057A",
        status: state.status,
        customerPhone: "+573001234567",
        foodAmountCop: 32000,
        deliveryFeeCop: 6000,
        ...(state.pickupPin ? { pickupPin: state.pickupPin } : {}),
      });
    }

    if (pathname.endsWith(`/orders/${ORDER_ID}/events`) && method === "GET") {
      const state = options.getOrderState();
      return json({
        events: [
          {
            id: "ev-1",
            fromStatus: "SEEKING_COURIER",
            toStatus: state.status,
            actorKind: "COURIER",
            createdAt: "2026-12-02T15:05:00.000Z",
          },
        ],
      });
    }

    if (pathname.endsWith(`/orders/${ORDER_ID}/tracking-link`) && method === "POST") {
      const issued = options.onCreateTracking
        ? options.onCreateTracking()
        : { token: "trk_057_activo", expiresAt: "2026-12-03T03:30:00.000Z" };
      return json(issued, 201);
    }

    if (pathname.endsWith(`/orders/${ORDER_ID}/tracking-link/revoke`) && method === "POST") {
      options.onRevokeTracking?.();
      return json({ revoked: true }, 201);
    }

    return json({});
  });
}

test.describe("ORDEN 057 — Restaurante: sondeo automático, revocar enlace y vencimiento visible", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`a ${String(viewport.width)}px: sondeo automático cada 15s, cambio de estado con PIN, vencimiento en hora Colombia, revocación y regeneración sin desborde`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.clock.install({ time: new Date("2026-12-02T20:00:00.000Z") });

      let orderState: OrderState = { status: "SEEKING_COURIER" };
      let failMine = false;
      let mineCalls = 0;
      let detailCalls = 0;
      let createCount = 0;
      let revokeCalls = 0;

      await setupRestaurantMocks(page, {
        getOrderState: () => orderState,
        shouldFailOrdersMine: () => failMine,
        onOrdersMine: () => {
          mineCalls += 1;
        },
        onOrderDetail: () => {
          detailCalls += 1;
        },
        onCreateTracking: () => {
          createCount += 1;
          if (createCount === 1) {
            // Vigente: 02/12 22:30 hora de Colombia
            return { token: "trk_057_v1", expiresAt: "2026-12-03T03:30:00.000Z" };
          }
          if (createCount === 2) {
            // Ya vencido (antes de 2026-12-02T20:00:00Z)
            return { token: "trk_057_vencido", expiresAt: "2026-12-02T18:00:00.000Z" };
          }
          // Nuevo enlace vigente
          return { token: "trk_057_v3", expiresAt: "2026-12-03T05:15:00.000Z" };
        },
        onRevokeTracking: () => {
          revokeCalls += 1;
        },
      });

      await page.goto("/restaurante/pedidos", { waitUntil: "domcontentloaded" });
      await expect(page.getByTestId(`restaurant-order-card-${ORDER_ID}`)).toBeVisible();
      await expect(page.getByTestId("orders-updated-ago")).toContainText(/Actualizado hace \d+s/);

      // Abrir detalle del pedido para verificar que también se refresca automáticamente
      await page.getByRole("button", { name: "Consultar estado y eventos" }).click();
      await expect(page.getByText(/Buscando domiciliario/).first()).toBeVisible();
      const detailCallsBeforePoll = detailCalls;

      // 1) Cambia estado a ACCEPTED con PIN de recogida -> tras 15 s aparece solo sin pulsar botón
      orderState = { status: "ACCEPTED", pickupPin: "654321" };
      await page.clock.runFor(15_100);

      await expect(page.getByTestId(`restaurant-order-card-${ORDER_ID}`)).toContainText(
        "Domiciliario asignado",
      );
      await expect(page.getByTestId(`restaurant-order-card-${ORDER_ID}`)).toContainText("654321");
      await expect(page.getByTestId(`order-new-status-badge-${ORDER_ID}`)).toHaveText(
        "Nuevo estado",
      );
      await expect(page.getByTestId("orders-status-live-region")).toHaveText(
        "Pedido 057A: ahora Domiciliario asignado",
      );
      expect(detailCalls).toBeGreaterThan(detailCallsBeforePoll);

      // 2) Error de sondeo -> aviso discreto y desaparece al recuperarse tras backoff de 30 s
      failMine = true;
      await page.clock.runFor(15_100);
      await expect(page.getByTestId("orders-polling-error")).toHaveText(
        "No pudimos actualizar. Reintentando…",
      );
      failMine = false;
      await page.clock.runFor(30_100);
      await expect(page.getByTestId("orders-polling-error")).toHaveCount(0);
      expect(mineCalls).toBeGreaterThanOrEqual(4);

      // 3) Generar enlace público -> muestra vencimiento en hora de Colombia + botones ORDEN 053 + Revocar
      await page.getByRole("button", { name: "Generar enlace público" }).click();
      await expect(page.getByTestId("restaurant-tracking-share")).toBeVisible();
      await expect(page.getByTestId("tracking-expiration-label")).toHaveText(
        "Vence el 02/12 a las 22:30 (hora de Colombia)",
      );

      const copyBtn = page.getByTestId("copy-tracking-link-btn");
      const waBtn = page.getByTestId("whatsapp-tracking-link-btn");
      const revokeBtn = page.getByTestId("revoke-tracking-link-btn");
      for (const control of [copyBtn, waBtn, revokeBtn]) {
        const box = await control.boundingBox();
        expect(box).not.toBeNull();
        if (!box) throw new Error("Control sin boundingBox");
        expect(box.height).toBeGreaterThanOrEqual(44);
        expect(box.width).toBeGreaterThanOrEqual(44);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.screenshot({
        path: path.join(SHOTS_DIR, `orden-057-pedidos-${String(viewport.width)}px.png`),
        fullPage: true,
      });

      // 4) Revocar enlace con confirmación -> llama endpoint, limpia pantalla y permite generar nuevo
      await revokeBtn.click();
      await expect(page.getByTestId("revoke-tracking-confirm")).toContainText(
        "El cliente dejará de ver el seguimiento",
      );
      if (viewport.width === 360) {
        mkdirSync(SHOTS_DIR, { recursive: true });
        await page.screenshot({
          path: path.join(SHOTS_DIR, "orden-057-revocar-360px.png"),
          fullPage: true,
        });
      }
      await page.getByTestId("confirm-revoke-tracking-btn").click();
      expect(revokeCalls).toBe(1);
      await expect(page.getByTestId("restaurant-tracking-share")).toHaveCount(0);
      await expect(page.getByRole("status").first()).toContainText(
        "Enlace revocado. Puedes generar uno nuevo.",
      );

      // 5) Generar segundo enlace (ya vencido) -> muestra «Enlace vencido» y «Generar enlace nuevo»
      await page.getByRole("button", { name: "Generar enlace público" }).click();
      await expect(page.getByTestId("tracking-expiration-label")).toHaveText("Enlace vencido");
      const regenBtn = page.getByTestId("regenerate-tracking-link-btn");
      await expect(regenBtn).toBeVisible();
      const regenBox = await regenBtn.boundingBox();
      expect(regenBox).not.toBeNull();
      if (!regenBox) throw new Error("Regenerar sin boundingBox");
      expect(regenBox.height).toBeGreaterThanOrEqual(44);

      // 6) Pulsar «Generar enlace nuevo» -> entrega nuevo enlace vigente (03/12 00:15 hora Colombia)
      await regenBtn.click();
      await expect(page.getByTestId("restaurant-tracking-url")).toContainText("trk_057_v3");
      await expect(page.getByTestId("tracking-expiration-label")).toHaveText(
        "Vence el 03/12 a las 00:15 (hora de Colombia)",
      );
      await expect(page.getByTestId("regenerate-tracking-link-btn")).toHaveCount(0);
    });
  }
});
