import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// D13 (opción A): «Pedir comida» abre el directorio público SIN sesión; el resto de /cliente la exige.
const SHOTS_DIR = process.env["PEDIR_PUBLICO_SHOTS_DIR"] ?? "test-results/pedir-publico";

const DIRECTORY = {
  items: [
    {
      tradeName: "Asadero Demo",
      branchName: "Centro",
      neighborhood: "Parque Principal",
      whatsapp: "+573001112233",
    },
    {
      tradeName: "Pizzería Demo",
      branchName: "Norte",
      neighborhood: null,
      whatsapp: "+573004445566",
    },
  ],
  total: 2,
  limit: 20,
  offset: 0,
};

async function mockAnonymous(page: Page): Promise<{ privateCalls: string[] }> {
  const privateCalls: string[] = [];
  await page.route("**/api/proxy/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname.endsWith("/api/proxy/public/restaurants")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify(DIRECTORY),
      });
      return;
    }
    if (url.pathname.endsWith("/api/proxy/auth/me")) {
      await route.fulfill({
        status: 401,
        contentType: "application/json",
        body: JSON.stringify({ message: "No autenticado" }),
      });
      return;
    }
    privateCalls.push(`${route.request().method()} ${url.pathname}`);
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ message: "No autenticado" }),
    });
  });
  return { privateCalls };
}

for (const width of [390, 360] as const) {
  test.describe(`Pedir comida público a ${String(width)}px`, () => {
    test("la tarjeta de la portada anónima abre el directorio sin pedir sesión y sin desbordar", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      const { privateCalls } = await mockAnonymous(page);

      await page.goto("/");
      const card = page.getByTestId("home-card-pedir");
      await expect(card).toBeVisible();
      await expect(card).toHaveAttribute("href", "/cliente/pedir");
      await card.click();

      await expect(page).toHaveURL(/\/cliente\/pedir$/);
      await expect(page.getByTestId("cliente-pedir-screen")).toBeVisible();
      await expect(page.getByTestId("client-directory-section")).toBeVisible();
      await expect(page.getByTestId("directory-item")).toHaveCount(2);
      await expect(page.getByText("Asadero Demo")).toBeVisible();

      // Sin acceso de cliente ni panel autenticado.
      await expect(page.getByTestId("tab-login")).toHaveCount(0);
      await expect(page.getByText("Acceso de cliente")).toHaveCount(0);
      await expect(page.getByText("Panel de Cliente")).toHaveCount(0);
      await expect(page.getByText("Redirigiendo al acceso de cliente")).toHaveCount(0);
      // Sigue en la URL pública (no fue redirigido a /cliente).
      expect(new URL(page.url()).pathname).toBe("/cliente/pedir");

      // Enlaces privados no se ofrecen a un visitante; sí los públicos.
      await expect(page.getByTestId("cliente-pedir-public-seguir")).toHaveAttribute("href", "/");
      await expect(page.getByTestId("cliente-pedir-public-login")).toHaveAttribute(
        "href",
        "/cliente",
      );
      await expect(page.locator('a[href="/cliente/tarifa"]')).toHaveCount(0);
      await expect(page.locator('a[href="/cliente/seguir"]')).toHaveCount(0);

      // Ninguna llamada a API privada (solo auth/me para saber si hay sesión).
      expect(privateCalls).toEqual([]);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
      await page.screenshot({
        path: path.join(SHOTS_DIR, `pedir-publico-${String(width)}px.png`),
        fullPage: true,
      });
    });

    test("el resto de /cliente sigue exigiendo sesión y muestra el acceso", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);

      for (const route of ["/cliente/seguir", "/cliente/tarifa", "/cliente/cuenta"]) {
        await page.goto(route);
        await expect(page).toHaveURL(/\/cliente$/);
        await expect(page.getByTestId("tab-login")).toBeVisible();
        await expect(page.getByTestId("directory-item")).toHaveCount(0);
        await expect(page.getByTestId("cliente-pedir-screen")).toHaveCount(0);
      }

      await page.goto("/cliente");
      await expect(page.getByTestId("tab-login")).toBeVisible();
      await expect(page.getByTestId("cliente-home-screen")).toHaveCount(0);
    });
  });
}

test("un rol de otro tipo con cookie sigue siendo redirigido por el middleware desde /cliente/pedir", async ({
  playwright,
}) => {
  const baseURL = process.env["WEB_BASE_URL"] || "http://127.0.0.1:3000";
  const api = await playwright.request.newContext({
    baseURL,
    extraHTTPHeaders: { cookie: "domigoo_role=RESTAURANT" },
  });
  try {
    const res = await api.get("/cliente/pedir", { maxRedirects: 0 });
    expect(res.status()).toBe(307);
    expect(new URL(res.headers()["location"] ?? "", baseURL).pathname).toBe("/restaurante");
  } finally {
    await api.dispose();
  }
});
