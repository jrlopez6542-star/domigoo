import { expect, test } from "@playwright/test";

test.describe("ORDEN 033 (D10a) - Restaurante cancela borrador DRAFT con confirmación en 390px y 360px", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`cancela un pedido DRAFT con confirmación, oculta cancelar en PICKED_UP y sin desborde a ${String(viewport.width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);

      let draftStatus = "DRAFT";
      let cancelPayload: { reason?: string } | null = null;

      await page.route("**/api/proxy/**", async (route) => {
        const url = route.request().url();
        const method = route.request().method();

        if (url.endsWith("/auth/me") && method === "GET") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              id: "usr-rest-033",
              email: "restaurante-033@example.invalid",
              status: "ACTIVE",
              activeRole: "RESTAURANT",
            }),
          });
          return;
        }
        if (url.endsWith("/restaurants/mine/branches") && method === "GET") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              branches: [
                {
                  id: "branch-033-1",
                  restaurantId: "rest-033-1",
                  restaurantName: "Asadero Tocancipá Prueba",
                  establishmentName: "Asadero Tocancipá Prueba",
                  name: "Sede Principal",
                  addressLine: "Calle 33 # 4-10, Tocancipá",
                  publicPhone: "+573001112233",
                  membershipRole: "OWNER",
                  status: "ACTIVE",
                  restaurantStatus: "ACTIVE",
                  hours: [],
                },
              ],
            }),
          });
          return;
        }
        if (url.endsWith("/orders/mine") && method === "GET") {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              role: "RESTAURANT",
              orders: [
                {
                  id: "ord-draft-033",
                  referenceCode: "DRF033",
                  status: draftStatus,
                  branchName: "Sede Principal",
                  customerName: null,
                  dropoffAddress: null,
                  deliveryFeeCop: 6000,
                  foodAmountCop: 25000,
                  paymentMethod: "CASH",
                  pickupPin: null,
                  createdAt: "2026-11-30T18:00:00.000Z",
                },
                {
                  id: "ord-picked-033",
                  referenceCode: "PKD033",
                  status: "PICKED_UP",
                  branchName: "Sede Principal",
                  customerName: "Laura Prueba",
                  dropoffAddress: "Carrera 6 # 12-30",
                  deliveryFeeCop: 6500,
                  foodAmountCop: 32000,
                  paymentMethod: "CASH",
                  pickupPin: null,
                  createdAt: "2026-11-30T17:40:00.000Z",
                },
              ],
            }),
          });
          return;
        }
        if (url.endsWith("/orders/ord-draft-033/cancel") && method === "POST") {
          cancelPayload = route.request().postDataJSON() as { reason?: string };
          draftStatus = "CANCELLED_RESTAURANT";
          await route.fulfill({
            status: 201,
            contentType: "application/json",
            body: JSON.stringify({
              id: "ord-draft-033",
              fromStatus: "DRAFT",
              toStatus: "CANCELLED_RESTAURANT",
              status: "CANCELLED_RESTAURANT",
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });

      await page.goto("/restaurante/pedidos", { waitUntil: "networkidle" });

      const draftCard = page.getByTestId("restaurant-order-card-ord-draft-033");
      const pickedCard = page.getByTestId("restaurant-order-card-ord-picked-033");
      await expect(draftCard).toBeVisible();
      await expect(pickedCard).toBeVisible();

      // El pedido DRAFT muestra "Cancelar pedido"; el pedido PICKED_UP NO lo muestra
      const cancelDraftBtn = page.getByTestId("cancel-order-btn-ord-draft-033");
      await expect(cancelDraftBtn).toBeVisible();
      await expect(page.getByTestId("cancel-order-btn-ord-picked-033")).toHaveCount(0);

      // Objetivo táctil >= 44px
      const btnBox = await cancelDraftBtn.boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      expect(btnBox?.width ?? 0).toBeGreaterThanOrEqual(44);

      // Abrir confirmación de cancelación y validar que no hay desborde horizontal
      await cancelDraftBtn.click();
      const confirmPanel = page.getByTestId("cancel-confirm-ord-draft-033");
      await expect(confirmPanel).toBeVisible();

      const overflowConfirm = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflowConfirm.scrollWidth).toBeLessThanOrEqual(overflowConfirm.clientWidth);

      const confirmBtn = page.getByTestId("confirm-cancel-btn-ord-draft-033");
      const confirmBox = await confirmBtn.boundingBox();
      expect(confirmBox).not.toBeNull();
      expect(confirmBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(confirmBtn).toBeDisabled();

      await confirmPanel
        .getByLabel("Motivo de cancelación")
        .fill("Cliente canceló antes de enviar");
      await expect(confirmBtn).toBeEnabled();
      await confirmBtn.click();

      await expect(page.getByRole("status")).toContainText("Cancelado por el restaurante");
      await expect(draftCard).toContainText("Cancelado por el restaurante");
      await expect(page.getByTestId("cancel-order-btn-ord-draft-033")).toHaveCount(0);
      expect(cancelPayload).toEqual({ reason: "Cliente canceló antes de enviar" });

      // Sin scroll horizontal tras cancelar
      const overflowAfter = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflowAfter.scrollWidth).toBeLessThanOrEqual(overflowAfter.clientWidth);
    });
  }
});
