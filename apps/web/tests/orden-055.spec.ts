import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

async function expectNoOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
}

async function maybeCaptureShot(page: Page, filename: string) {
  const dir = process.env["ORDEN055_SHOTS_DIR"];
  if (!dir) {
    return;
  }
  await page.screenshot({ path: path.join(dir, filename), fullPage: false });
}

test.describe("ORDEN 055 — Web cambio obligatorio de contraseña y opción voluntaria (390px y 360px)", () => {
  test("restaurante con mustChangePassword=true queda bloqueado hasta cambiar su contraseña y luego entra al portal", async ({
    page,
  }) => {
    let mustChange = true;
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/me") && method === "GET") {
        return json(401, { message: "Sesión inválida" });
      }
      if (reqUrl.pathname.endsWith("/auth/login") && method === "POST") {
        return json(200, {
          id: "usr-rest-055",
          email: "restaurante-055@example.invalid",
          phoneE164: null,
          status: "ACTIVE",
          mustChangePassword: true,
        });
      }
      if (reqUrl.pathname.endsWith("/auth/change-password") && method === "POST") {
        const body = route.request().postDataJSON() as {
          currentPassword?: string;
          newPassword?: string;
        };
        if (body.currentPassword !== "TempRest23456789") {
          return json(401, { message: "La contraseña actual no es correcta" });
        }
        mustChange = false;
        return json(200, { ok: true, mustChangePassword: false });
      }
      if (reqUrl.pathname.endsWith("/branches/mine") && method === "GET") {
        if (mustChange) {
          return json(403, {
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "Debes cambiar tu contraseña",
          });
        }
        return json(200, { branches: [] });
      }
      if (reqUrl.pathname.endsWith("/orders/mine") && method === "GET") {
        return json(200, { orders: [] });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/restaurante", { waitUntil: "networkidle" });
    await page.getByLabel(/Correo electrónico o celular/i).fill("restaurante-055@example.invalid");
    await page.getByLabel(/Contraseña \(mínimo 12 caracteres\)/i).fill("TempRest23456789");
    await page.getByRole("button", { name: "Ingresar" }).click();

    const blocking = page.getByTestId("force-change-password-screen");
    await expect(blocking).toBeVisible();
    await expect(blocking).toContainText("Cambia tu contraseña");
    await expect(page.getByTestId("restaurante-home-screen")).toHaveCount(0);

    const currentInput = page.getByLabel("Contraseña actual", { exact: true });
    const newInput = page.getByLabel("Nueva contraseña (mínimo 12 caracteres)", { exact: true });
    const confirmInput = page.getByLabel("Confirmar nueva contraseña", { exact: true });

    // Mostrar/ocultar y objetivos táctiles >= 44x44 + cero desborde a 390px y 360px
    const toggleBtn = page.getByRole("button", { name: "Mostrar contraseña actual" });
    await expect(toggleBtn).toBeVisible();
    expect((await toggleBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect((await toggleBtn.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
    await toggleBtn.click();
    await expect(currentInput).toHaveAttribute("type", "text");

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoOverflow(page);
      const submitBox = await page.getByTestId("change-password-submit-btn").boundingBox();
      expect(submitBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      await maybeCaptureShot(page, `orden-055-web-bloqueo-${String(width)}px.png`);
    }

    // Contraseñas distintas -> error
    await currentInput.fill("TempRest23456789");
    await newInput.fill("NuevaClaveRest055!");
    await confirmInput.fill("OtraClaveDistinta055!");
    await page.getByTestId("change-password-submit-btn").click();
    await expect(page.getByTestId("change-password-error")).toContainText(
      "La confirmación no coincide",
    );

    // Contraseña actual incorrecta -> error 401
    await currentInput.fill("ClaveIncorrecta999");
    await confirmInput.fill("NuevaClaveRest055!");
    await page.getByTestId("change-password-submit-btn").click();
    await expect(page.getByTestId("change-password-error")).toContainText(
      "La contraseña actual no es correcta",
    );

    // Cambio exitoso -> desbloquea el portal
    await currentInput.fill("TempRest23456789");
    await page.getByTestId("change-password-submit-btn").click();
    await expect(blocking).toHaveCount(0);
    await expect(page.getByTestId("restaurante-home-screen")).toBeVisible();
  });

  test("domiciliario redirige automáticamente a Cambia tu contraseña si una API responde PASSWORD_CHANGE_REQUIRED", async ({
    page,
  }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/me") && method === "GET") {
        return json(200, {
          id: "usr-courier-055",
          email: null,
          phoneE164: "+573001110555",
          status: "ACTIVE",
          mustChangePassword: false,
        });
      }
      if (reqUrl.pathname.endsWith("/couriers/me") && method === "GET") {
        return json(403, {
          code: "PASSWORD_CHANGE_REQUIRED",
          message: "Debes cambiar tu contraseña",
        });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 360, height: 844 });
    await page.goto("/domiciliario", { waitUntil: "networkidle" });
    await expect(page.getByTestId("force-change-password-screen")).toBeVisible();
    await expectNoOverflow(page);
  });

  test("usuario autenticado puede cambiar contraseña voluntariamente desde Mi cuenta", async ({
    page,
  }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/me") && method === "GET") {
        return json(200, {
          id: "usr-rest-vol-055",
          email: "rest-vol-055@example.invalid",
          phoneE164: null,
          status: "ACTIVE",
          mustChangePassword: false,
        });
      }
      if (reqUrl.pathname.endsWith("/branches/mine") && method === "GET") {
        return json(200, { branches: [] });
      }
      if (reqUrl.pathname.endsWith("/orders/mine") && method === "GET") {
        return json(200, { orders: [] });
      }
      if (reqUrl.pathname.endsWith("/auth/change-password") && method === "POST") {
        return json(200, { ok: true, mustChangePassword: false });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/restaurante/cuenta", { waitUntil: "networkidle" });

    const voluntary = page.getByTestId("voluntary-change-password-section");
    await expect(voluntary).toBeVisible();
    await page.getByLabel("Contraseña actual", { exact: true }).fill("ClaveActual2026!");
    await page
      .getByLabel("Nueva contraseña (mínimo 12 caracteres)", { exact: true })
      .fill("ClaveNuevaVoluntaria2026!");
    await page
      .getByLabel("Confirmar nueva contraseña", { exact: true })
      .fill("ClaveNuevaVoluntaria2026!");
    await page.getByTestId("change-password-submit-btn").click();
    await expect(page.getByTestId("change-password-success")).toContainText(
      "Contraseña actualizada correctamente",
    );

    await page.setViewportSize({ width: 360, height: 844 });
    await expectNoOverflow(page);
  });
});
