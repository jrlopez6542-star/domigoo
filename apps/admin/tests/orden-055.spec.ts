import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

type Role = "SUPERADMIN" | "OPERATIONS" | "SECURITY" | "REVIEWER";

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

async function login(page: Page, email: string, password = "ClavePruebaDomigoo2026") {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByLabel(/Correo o teléfono/i).fill(email);
  await page.getByLabel(/Contraseña/i).fill(password);
  await page.getByRole("button", { name: "Entrar" }).click();
}

test.describe("ORDEN 055 — Admin Cuentas (SUPERADMIN) y cambio obligatorio (390px y 360px)", () => {
  test("SUPERADMIN restablece contraseña en Cuentas, ve el cuadro una sola vez y se descarta al cerrar o salir", async ({
    page,
  }) => {
    const resetPayloads: Array<{ email?: string; phoneE164?: string; reason?: string }> = [];
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/login") && method === "POST") {
        return json(200, {
          id: "usr-super-055",
          email: "super-055@example.invalid",
          mustChangePassword: false,
        });
      }
      if (reqUrl.pathname.endsWith("/admin/me") && method === "GET") {
        return json(200, { role: "SUPERADMIN" });
      }
      if (reqUrl.pathname.endsWith("/admin/stats") && method === "GET") {
        return json(200, {
          ordersByStatus: {},
          eligibleCouriers: 2,
          medianAcceptSeconds: 15,
          openIncidents: 0,
        });
      }
      if (reqUrl.pathname.endsWith("/admin/restaurants") && method === "GET") {
        return json(200, { restaurants: [], nextCursor: null });
      }
      if (reqUrl.pathname.endsWith("/admin/users/reset-password") && method === "POST") {
        resetPayloads.push(
          route.request().postDataJSON() as { email?: string; phoneE164?: string; reason?: string },
        );
        return json(200, { temporaryPassword: "AbCdEfGh23456789" });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "super-055@example.invalid");
    await expect(page.getByTestId("admin-session")).toBeVisible();

    const navAccounts = page.getByTestId("nav-accounts");
    await expect(navAccounts).toBeVisible();
    await navAccounts.click();

    const section = page.getByTestId("section-accounts");
    await expect(section).toBeVisible();
    await section.scrollIntoViewIfNeeded();

    await page.getByTestId("admin-reset-identifier-input").fill("local-055@example.invalid");
    await page
      .getByTestId("admin-reset-reason-input")
      .fill("Solicitud verificada por llamada con el dueño");
    await expect(page.getByTestId("admin-reset-reason-counter")).toHaveText("45/200");

    const submitBtn = page.getByTestId("admin-reset-password-submit-btn");
    expect((await submitBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await submitBtn.click();

    const tempBox = page.getByTestId("admin-temp-password-box");
    await expect(tempBox).toBeVisible();
    await expect(page.getByTestId("admin-temp-password-value")).toHaveText("AbCdEfGh23456789");
    await expect(page.getByTestId("admin-temp-password-notice")).toHaveText(
      "Entrégala por un canal seguro. El usuario deberá cambiarla al ingresar. No se vuelve a mostrar.",
    );
    expect(resetPayloads).toEqual([
      {
        email: "local-055@example.invalid",
        reason: "Solicitud verificada por llamada con el dueño",
      },
    ]);

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoOverflow(page);
      for (const id of ["admin-temp-password-copy-btn", "admin-temp-password-close-btn"]) {
        const box = await page.getByTestId(id).boundingBox();
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
      }
      await section.scrollIntoViewIfNeeded();
      await maybeCaptureShot(page, `orden-055-admin-cuentas-${String(width)}px.png`);
    }

    // Cerrar descarta el valor del estado
    await page.getByTestId("admin-temp-password-close-btn").click();
    await expect(tempBox).toHaveCount(0);

    // Generar otra vez y salir a otra sección también descarta el valor
    await page.getByTestId("admin-reset-identifier-input").fill("+573001112233");
    await page
      .getByTestId("admin-reset-reason-input")
      .fill("Verificación de identidad por soporte");
    await submitBtn.click();
    await expect(tempBox).toBeVisible();
    await page.getByTestId("nav-stats").click();
    await expect(tempBox).toHaveCount(0);
  });

  for (const role of ["OPERATIONS", "REVIEWER", "SECURITY"] as const satisfies readonly Role[]) {
    test(`${role} no ve la sección Cuentas ni su enlace`, async ({ page }) => {
      await page.route("**/api/proxy/**", async (route) => {
        const reqUrl = new URL(route.request().url());
        const json = (status: number, body: unknown) =>
          route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (reqUrl.pathname.endsWith("/auth/login")) {
          return json(200, { id: `usr-${role.toLowerCase()}`, mustChangePassword: false });
        }
        if (reqUrl.pathname.endsWith("/admin/me")) {
          return json(200, { role });
        }
        if (reqUrl.pathname.endsWith("/admin/stats")) {
          return json(200, {
            ordersByStatus: {},
            eligibleCouriers: 0,
            medianAcceptSeconds: null,
            openIncidents: 0,
          });
        }
        return route.fulfill({ status: 204, body: "" });
      });

      await page.setViewportSize({ width: 360, height: 844 });
      await login(page, `${role.toLowerCase()}@example.invalid`);
      await expect(page.getByTestId("admin-session")).toBeVisible();
      await expect(page.getByTestId("nav-accounts")).toHaveCount(0);
      await expect(page.getByTestId("section-accounts")).toHaveCount(0);
    });
  }

  test("administrador con mustChangePassword=true queda bloqueado en Cambia tu contraseña hasta completarla", async ({
    page,
  }) => {
    let changed = false;
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/login") && method === "POST") {
        return json(200, {
          id: "usr-ops-forced",
          email: "ops-forced@example.invalid",
          mustChangePassword: true,
        });
      }
      if (reqUrl.pathname.endsWith("/auth/change-password") && method === "POST") {
        const body = route.request().postDataJSON() as {
          currentPassword?: string;
          newPassword?: string;
        };
        if (body.currentPassword !== "TempClave2345678") {
          return json(401, { message: "La contraseña actual no es correcta" });
        }
        changed = true;
        return json(200, { ok: true, mustChangePassword: false });
      }
      if (reqUrl.pathname.endsWith("/admin/me") && method === "GET") {
        if (!changed) {
          return json(403, {
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "Debes cambiar tu contraseña",
          });
        }
        return json(200, { role: "OPERATIONS" });
      }
      if (reqUrl.pathname.endsWith("/admin/stats") && method === "GET") {
        return json(200, {
          ordersByStatus: {},
          eligibleCouriers: 1,
          medianAcceptSeconds: 10,
          openIncidents: 0,
        });
      }
      if (reqUrl.pathname.endsWith("/admin/restaurants") && method === "GET") {
        return json(200, { restaurants: [], nextCursor: null });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await login(page, "ops-forced@example.invalid", "TempClave2345678");

    const screen = page.getByTestId("admin-force-change-password-screen");
    await expect(screen).toBeVisible();
    await expect(page.getByTestId("section-stats")).toHaveCount(0);
    await expect(page.getByTestId("nav-stats")).toHaveCount(0);

    const currentInput = page.getByLabel("Contraseña actual", { exact: true });
    const newInput = page.getByLabel("Nueva contraseña (mínimo 12 caracteres)", { exact: true });
    const confirmInput = page.getByLabel("Confirmar nueva contraseña", { exact: true });

    // Contraseñas distintas -> error claro
    await currentInput.fill("TempClave2345678");
    await newInput.fill("NuevaClaveSegura055!");
    await confirmInput.fill("OtraClaveDistinta055!");
    await page.getByTestId("admin-change-password-submit-btn").click();
    await expect(page.getByTestId("admin-change-password-error")).toContainText(
      "La confirmación no coincide",
    );

    // Contraseña actual incorrecta -> error de la API
    await currentInput.fill("Equivocada123456");
    await confirmInput.fill("NuevaClaveSegura055!");
    await page.getByTestId("admin-change-password-submit-btn").click();
    await expect(page.getByTestId("admin-change-password-error")).toContainText(
      "La contraseña actual no es correcta",
    );

    await page.setViewportSize({ width: 360, height: 844 });
    await expectNoOverflow(page);

    // Cambio exitoso -> desbloquea panel
    await currentInput.fill("TempClave2345678");
    await page.getByTestId("admin-change-password-submit-btn").click();
    await expect(screen).toHaveCount(0);
    await expect(page.getByTestId("admin-session")).toBeVisible();
    await expect(page.getByTestId("section-stats")).toBeVisible();
  });
});
