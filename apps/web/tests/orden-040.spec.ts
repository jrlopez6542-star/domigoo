import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Capturas opcionales fuera del repositorio: L4A_SHOTS_DIR=/ruta/absoluta
const SHOTS_DIR = process.env["L4A_SHOTS_DIR"];

const MINIMUM_FEE = 6000;

async function mockRestaurantApi(page: Page, created: { body: unknown }[]): Promise<void> {
  await page.route("**/api/proxy/**", async (route) => {
    const request = route.request();
    const url = request.url();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.endsWith("/auth/me")) {
      return json({
        id: "usr-l4a",
        email: "restaurante-l4a@example.invalid",
        status: "ACTIVE",
        activeRole: "RESTAURANT",
      });
    }
    if (url.endsWith("/branches/mine")) {
      return json({
        branches: [
          {
            id: "11111111-1111-4111-8111-111111111111",
            restaurantId: "22222222-2222-4222-8222-222222222222",
            restaurantName: "Restaurante de prueba",
            establishmentName: "Local",
            name: "Principal",
            addressLine: "Calle sintética 1",
            status: "ACTIVE",
            restaurantStatus: "ACTIVE",
            membershipRole: "OWNER",
          },
        ],
      });
    }
    if (url.endsWith("/orders/mine")) {
      return json({ role: "RESTAURANT", orders: [] });
    }
    if (url.endsWith("/site"))
      return json({
        branchId: "11111111-1111-4111-8111-111111111111",
        longitude: -73.9125,
        latitude: 4.9652,
      });
    if (url.endsWith("/tariffs/quote")) {
      return json({ deliveryFeeCop: MINIMUM_FEE, distanceMeters: 1800 });
    }
    if (url.endsWith("/api/proxy/orders") && request.method() === "POST") {
      created.push({ body: request.postDataJSON() });
      return json({ id: "33333333-3333-4333-8333-333333333333", status: "DRAFT" }, 201);
    }
    return json({});
  });
}

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR) {
    await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true });
  }
}

test.describe("ORDEN 040 (L4-A) - valor acordado del domicilio >= tarifa mínima publicada", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`asistente de nuevo domicilio a ${String(viewport.width)}px: muestra el mínimo, bloquea valores menores, registra mayores y cumple 44px sin desborde`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const created: { body: unknown }[] = [];
      await mockRestaurantApi(page, created);
      await page.goto("/restaurante/nuevo-domicilio", { waitUntil: "networkidle" });

      const help = page.getByTestId("delivery-fee-help");
      await expect(page.getByText("Valor acordado del domicilio (COP)")).toBeVisible();
      await expect(help).toContainText("Cotiza primero");
      await expect(help).toContainText("DOMIGOO solo registra este valor");
      await shot(page, `040-paso1-sin-cotizar-${String(viewport.width)}`);

      await page.getByLabel("Pega las coordenadas de Google Maps").fill("4.9701, -73.9180");
      await page.getByRole("button", { name: "Ubicar coordenadas" }).click();
      await page.getByRole("button", { name: "Confirmar ubicación" }).click();
      await expect(page.locator(".dg-pill", { hasText: "Tarifa mínima publicada" })).toBeVisible();
      await expect(help).toContainText("igual o mayor a la mínima, nunca menor");
      await expect(help).toContainText("$6.000 COP");
      const feeInput = page.locator("#rest-delivery-fee");
      await expect(feeInput).toHaveValue(String(MINIMUM_FEE));
      await expect(feeInput).toHaveAttribute("min", String(MINIMUM_FEE));
      await shot(page, `040-paso1-cotizado-${String(viewport.width)}`);

      await page.getByTestId("wizard-step-2").click();
      const step2 = page.locator("#rest-delivery-fee-step2");
      // Valor menor: la validación propia lo bloquea sin llamar a la API (se omite la nativa del navegador).
      await page.evaluate(() => {
        document.querySelector("[data-testid='wizard-panel-2']")?.setAttribute("novalidate", "");
      });
      await step2.fill("5000");
      await page.getByRole("button", { name: "Crear borrador" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "tarifa mínima publicada" }),
      ).toBeVisible();
      expect(created).toHaveLength(0);
      await shot(page, `040-paso2-valor-menor-${String(viewport.width)}`);

      // Valor mayor: se envía tal cual a la API (que lo vuelve a validar al publicar).
      await step2.fill("7500");
      await page.getByRole("button", { name: "Crear borrador" }).click();
      await expect.poll(() => created.length).toBe(1);
      expect((created[0]?.body as { deliveryFeeCop: number }).deliveryFeeCop).toBe(7500);
      await shot(page, `040-paso2-valor-mayor-${String(viewport.width)}`);

      const metrics = await page.evaluate(() => {
        const doc = document.documentElement;
        const targets = [
          ...document.querySelectorAll(
            "[data-testid='wizard-panel-2'] input, [data-testid='wizard-panel-2'] select, [data-testid='wizard-panel-2'] button",
          ),
        ];
        return {
          pageOverflow: doc.scrollWidth > doc.clientWidth,
          small: targets
            .filter((el) => el.getBoundingClientRect().height < 43.5)
            .map((el) => el.id || el.textContent),
        };
      });
      expect(metrics.pageOverflow).toBe(false);
      expect(metrics.small).toEqual([]);
    });
  }
});
