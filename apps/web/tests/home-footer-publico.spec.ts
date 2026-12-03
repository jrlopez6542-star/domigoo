import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Pie de la portada: un visitante anónimo no termina en el acceso salvo en enlaces rotulados «Ingresar».
const SHOTS_DIR = process.env["HOME_FOOTER_SHOTS_DIR"] ?? "test-results/home-footer";

const DIRECTORY = {
  items: [
    {
      tradeName: "Asadero Demo",
      branchName: "Centro",
      neighborhood: "Parque Principal",
      whatsapp: "+573001112233",
    },
  ],
  total: 1,
  limit: 20,
  offset: 0,
};

async function mockAnonymous(page: Page): Promise<void> {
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
    await route.fulfill({
      status: 401,
      contentType: "application/json",
      body: JSON.stringify({ message: "No autenticado" }),
    });
  });
}

async function expectNoLogin(page: Page): Promise<void> {
  await expect(page.getByTestId("tab-login")).toHaveCount(0);
  await expect(page.getByText("Acceso de cliente")).toHaveCount(0);
  await expect(page.getByText("Redirigiendo al acceso de cliente")).toHaveCount(0);
}

for (const width of [390, 360] as const) {
  test.describe(`Pie de la portada anónima a ${String(width)}px`, () => {
    test("Pedidos y Restaurantes abren el directorio público sin pedir sesión", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);

      for (const id of ["home-eco-pedidos", "home-eco-restaurantes"]) {
        await page.goto("/");
        const link = page.getByTestId(id);
        await expect(link).toHaveAttribute("href", "/cliente/pedir");
        const box = await link.boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        await link.click();
        await expect(page).toHaveURL(/\/cliente\/pedir$/);
        await expect(page.getByTestId("client-directory-section")).toBeVisible();
        await expectNoLogin(page);
        // Esperar un poco por si hubiera una redirección tardía del portal.
        await page.waitForTimeout(600);
        expect(new URL(page.url()).pathname).toBe("/cliente/pedir");
      }
    });

    test("Seguimiento abre el formulario público de seguimiento y consulta /tracking sin sesión", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);
      await page.goto("/");

      await page.screenshot({
        path: path.join(SHOTS_DIR, `footer-${String(width)}px.png`),
        fullPage: true,
      });

      const seguimiento = page.getByTestId("home-eco-seguimiento");
      const box = await seguimiento.boundingBox();
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
      await expect(page.getByTestId("home-tracking-form")).toHaveCount(0);
      await seguimiento.click();

      expect(new URL(page.url()).pathname).toBe("/");
      await expect(page.getByTestId("home-tracking-form")).toBeVisible();
      const input = page.getByLabel("Código o enlace de seguimiento");
      await expect(input).toBeFocused();
      await expect(input).toBeInViewport();
      await expectNoLogin(page);
      await page.screenshot({
        path: path.join(SHOTS_DIR, `footer-seguimiento-${String(width)}px.png`),
      });

      // Pulsarlo de nuevo no cierra el formulario (a diferencia de la tarjeta, que alterna).
      await seguimiento.click();
      await expect(page.getByTestId("home-tracking-form")).toBeVisible();

      await input.fill("trk_codigo_inexistente");
      await page.getByRole("button", { name: "Consultar estado" }).click();
      await expect(page).toHaveURL(/\/tracking\/trk_codigo_inexistente$/);
      await expect(page.getByText("Enlace de seguimiento no disponible")).toBeVisible();
      await expectNoLogin(page);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    });

    test("Clientes y Domiciliarios se rotulan «Ingresar» y llevan a su acceso", async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);

      for (const [id, route, label] of [
        ["home-eco-clientes", "/cliente", "Clientes: ingresar"],
        ["home-eco-domiciliarios", "/domiciliario", "Domiciliarios: ingresar"],
      ] as const) {
        await page.goto("/");
        const link = page.getByTestId(id);
        await expect(link).toHaveAttribute("aria-label", label);
        await expect(link).toContainText("Ingresar");
        await link.click();
        await expect(page).toHaveURL(new RegExp(`${route}$`));
        await expect(page.getByTestId("tab-login")).toBeVisible();
      }
    });

    test("las rutas privadas de /cliente siguen exigiendo sesión", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);
      for (const route of ["/cliente/seguir", "/cliente/tarifa", "/cliente/cuenta"]) {
        await page.goto(route);
        await expect(page).toHaveURL(/\/cliente$/);
        await expect(page.getByTestId("tab-login")).toBeVisible();
      }
    });

    test("los enlaces legales del pie general se abren sin sesión", async ({ page }) => {
      await page.setViewportSize({ width, height: 800 });
      await mockAnonymous(page);
      for (const name of [
        "Términos y Condiciones",
        "Política de Privacidad",
        "Autorización de Datos",
        "Términos Restaurantes",
        "Términos Domiciliarios",
      ]) {
        await page.goto("/");
        await page.locator("footer").getByRole("link", { name }).click();
        await expect(page).toHaveURL(/\/(legal\/[a-z]+|privacidad)$/);
        await expectNoLogin(page);
      }
    });
  });
}
