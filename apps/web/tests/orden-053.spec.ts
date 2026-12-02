import { expect, test, type Page } from "@playwright/test";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

const ORDER_WITH_PHONE = "ord-053-with-phone";
const ORDER_NO_PHONE = "ord-053-no-phone";

async function mockRestaurantPedidosApi(page: Page): Promise<void> {
  await page.route("**/api/proxy/**", async (route) => {
    const request = route.request();
    const url = request.url();
    const method = request.method();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (url.endsWith("/auth/me")) {
      return json({
        id: "user-rest-053",
        email: "restaurante053@example.invalid",
        phoneE164: null,
        status: "ACTIVE",
      });
    }
    if (url.endsWith("/branches/mine")) {
      return json({
        branches: [
          {
            id: "branch-053",
            restaurantId: "rest-053",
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
    if (url.endsWith("/orders/mine")) {
      return json({
        orders: [
          {
            id: ORDER_WITH_PHONE,
            referenceCode: "053A",
            status: "ACCEPTED",
            branchName: "Sede Centro",
            foodAmountCop: 32000,
            deliveryFeeCop: 6000,
            paymentMethod: "CASH",
            customerName: "Cliente Ficticio",
            dropoffAddress: "Calle 8 # 4-20",
            pickupPin: "1234",
            createdAt: "2026-12-02T15:00:00.000Z",
          },
          {
            id: ORDER_NO_PHONE,
            referenceCode: "053B",
            status: "SEEKING_COURIER",
            branchName: "Sede Centro",
            foodAmountCop: 24000,
            deliveryFeeCop: 5500,
            paymentMethod: "TRANSFER",
            customerName: "Cliente Sin Teléfono",
            dropoffAddress: "Carrera 3 # 2-11",
            createdAt: "2026-12-02T15:05:00.000Z",
          },
        ],
      });
    }
    if (method === "POST" && url.endsWith(`/orders/${ORDER_WITH_PHONE}/tracking-link`)) {
      return json({ token: "trk_a/b 1" }, 201);
    }
    if (method === "GET" && url.endsWith(`/orders/${ORDER_WITH_PHONE}`)) {
      return json({
        id: ORDER_WITH_PHONE,
        referenceCode: "053A",
        status: "ACCEPTED",
        customerPhone: "+57 300 123-4567",
        foodAmountCop: 32000,
        deliveryFeeCop: 6000,
      });
    }
    if (method === "POST" && url.endsWith(`/orders/${ORDER_NO_PHONE}/tracking-link`)) {
      return json({ token: "trk_sin_tel_053" }, 201);
    }
    if (method === "GET" && url.endsWith(`/orders/${ORDER_NO_PHONE}`)) {
      return json({
        id: ORDER_NO_PHONE,
        referenceCode: "053B",
        status: "SEEKING_COURIER",
        customerPhone: null,
        foodAmountCop: 24000,
        deliveryFeeCop: 5500,
      });
    }
    return json({});
  });
}

test.describe("ORDEN 053 — Enlace absoluto de seguimiento, copiar y enviar por WhatsApp", () => {
  for (const viewport of VIEWPORTS) {
    const w = String(viewport.width);

    test(`portal restaurante a ${w}px: URL absoluta, objetivos >=44px, copiar con respaldo y wa.me con y sin teléfono`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await mockRestaurantPedidosApi(page);

      // Stub controlable del portapapeles para comprobar tanto éxito como respaldo de selección.
      await page.addInitScript(() => {
        const state = { failCopy: false, copied: "" };
        (window as unknown as { __clipboardTest?: typeof state }).__clipboardTest = state;
        Object.defineProperty(navigator, "clipboard", {
          configurable: true,
          value: {
            writeText: (text: string) => {
              if (state.failCopy) {
                return Promise.reject(new Error("Clipboard denied"));
              }
              state.copied = text;
              return Promise.resolve();
            },
          },
        });
      });

      await page.goto("/restaurante/pedidos", { waitUntil: "networkidle" });

      const origin = await page.evaluate(() => window.location.origin);
      const expectedAbsoluteUrl = `${origin}/tracking/trk_a%2Fb%201`;

      // 1) Generar enlace para pedido con teléfono en GET orders/:id
      const generateButtons = page.getByRole("button", { name: "Generar enlace público" });
      await expect(generateButtons).toHaveCount(2);
      await generateButtons.nth(0).click();

      const shareBox = page.getByTestId("restaurant-tracking-share");
      await expect(shareBox).toBeVisible();

      const link = page.getByTestId("restaurant-tracking-url");
      await expect(link).toHaveText(expectedAbsoluteUrl);
      await expect(link).toHaveAttribute("href", expectedAbsoluteUrl);

      const copyBtn = page.getByTestId("copy-tracking-link-btn");
      const waBtn = page.getByTestId("whatsapp-tracking-link-btn");
      await expect(copyBtn).toBeVisible();
      await expect(waBtn).toBeVisible();
      await expect(waBtn).toHaveAttribute("target", "_blank");
      await expect(waBtn).toHaveAttribute("rel", "noopener noreferrer");

      const expectedWaHref = `https://wa.me/573001234567?text=${encodeURIComponent(
        `Hola, sigue tu pedido de Asadero Tocancipá aquí: ${expectedAbsoluteUrl}`,
      )}`;
      await expect(waBtn).toHaveAttribute("href", expectedWaHref);

      // Objetivos táctiles >= 44x44 px, sin solape ni desborde horizontal
      const copyBox = await copyBtn.boundingBox();
      const waBox = await waBtn.boundingBox();
      expect(copyBox).not.toBeNull();
      expect(waBox).not.toBeNull();
      if (copyBox && waBox) {
        expect(copyBox.width).toBeGreaterThanOrEqual(44);
        expect(copyBox.height).toBeGreaterThanOrEqual(44);
        expect(waBox.width).toBeGreaterThanOrEqual(44);
        expect(waBox.height).toBeGreaterThanOrEqual(44);
        const horizontalOverlap =
          copyBox.x < waBox.x + waBox.width && copyBox.x + copyBox.width > waBox.x;
        const verticalOverlap =
          copyBox.y < waBox.y + waBox.height && copyBox.y + copyBox.height > waBox.y;
        expect(horizontalOverlap && verticalOverlap).toBe(false);
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
      );
      expect(overflow).toBe(false);

      // 2) Copiar enlace exitoso -> copia la URL absoluta y muestra feedback accesible role="status"
      await copyBtn.click();
      const feedback = page.getByTestId("tracking-copy-feedback");
      await expect(feedback).toHaveAttribute("role", "status");
      await expect(feedback).toContainText("copiado");
      const copied = await page.evaluate(
        () =>
          (window as unknown as { __clipboardTest?: { copied: string } }).__clipboardTest?.copied,
      );
      expect(copied).toBe(expectedAbsoluteUrl);

      // 3) Respaldo cuando falla el portapapeles -> selecciona el texto del enlace y avisa
      await page.evaluate(() => {
        const state = (window as unknown as { __clipboardTest?: { failCopy: boolean } })
          .__clipboardTest;
        if (state) state.failCopy = true;
      });
      await copyBtn.click();
      await expect(feedback).toContainText("Seleccionamos el enlace");
      const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? "");
      expect(selectedText).toBe(expectedAbsoluteUrl);

      // 4) Pedido sin teléfono -> abre https://wa.me/?text=... sin número en la ruta
      await generateButtons.nth(1).click();
      const expectedNoPhoneUrl = `${origin}/tracking/trk_sin_tel_053`;
      await expect(link).toHaveText(expectedNoPhoneUrl);
      await expect(waBtn).toHaveAttribute(
        "href",
        `https://wa.me/?text=${encodeURIComponent(
          `Hola, sigue tu pedido de Asadero Tocancipá aquí: ${expectedNoPhoneUrl}`,
        )}`,
      );
    });
  }
});
