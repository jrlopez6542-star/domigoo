import { expect, test } from "@playwright/test";

test.describe("Admin de verificación y suscripciones (M31)", () => {
  test("muestra reconocimiento de declaración tras ingreso admin y no ofrece cobro de tarjeta", async ({
    page,
  }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/login")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            id: "usr-admin-1",
            email: "admin-m31@example.invalid",
          }),
        });
        return;
      }
      if (url.endsWith("/admin/stats")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ordersByStatus: {},
            eligibleCouriers: 0,
            medianAcceptSeconds: null,
            openIncidents: 0,
          }),
        });
        return;
      }
      if (url.includes("/admin/verification-cases")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ cases: [] }),
        });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    });

    await page.goto("/");
    await expect(page).toHaveTitle(/Panel Administrativo/i);
    // ORDEN 009: antes de iniciar sesión no se muestran acciones operativas
    await expect(page.getByRole("button", { name: "Reconocer declaración de pago" })).toHaveCount(
      0,
    );
    await expect(page.getByText(/cobrar tarjeta/i)).toHaveCount(0);

    await page.getByLabel(/Correo o teléfono/i).fill("admin-m31@example.invalid");
    await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
    await page.getByRole("button", { name: "Entrar" }).click();

    await expect(page.getByTestId("admin-session")).toBeVisible();
    await expect(page.getByRole("button", { name: "Reconocer declaración de pago" })).toBeVisible();
    await expect(page.getByText(/cobrar tarjeta/i)).toHaveCount(0);
  });

  test("rechaza ingreso de usuario sin permisos administrativos", async ({ page }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/login")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: "usr-cliente-1" }),
        });
        return;
      }
      if (url.endsWith("/admin/stats")) {
        await route.fulfill({ status: 403, contentType: "application/json", body: "{}" });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    });

    await page.goto("/");
    await page.getByLabel(/Correo o teléfono/i).fill("cliente-sin-admin@ejemplo.com");
    await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
    await page.getByRole("button", { name: "Entrar" }).click();

    await expect(page.locator(".adm-alert--error")).toContainText(
      "Esta cuenta no tiene permisos administrativos.",
    );
    await expect(page.getByTestId("admin-session")).toHaveCount(0);
  });

  test("todas las imágenes de la pantalla de ingreso responden 200 y cargan con naturalWidth > 0", async ({
    page,
    request,
  }) => {
    const imgResponses = new Map<string, number>();
    page.on("response", (response) => {
      const reqType = response.request().resourceType();
      if (reqType === "image" || response.url().includes("/brand/")) {
        imgResponses.set(response.url(), response.status());
      }
    });

    await page.goto("/", { waitUntil: "networkidle" });

    const images = await page.evaluate(() =>
      Array.from(document.querySelectorAll("img")).map((img) => ({
        src: img.getAttribute("src") ?? "",
        currentSrc: img.currentSrc || img.src,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
      })),
    );

    expect(images.length).toBeGreaterThan(0);

    for (const img of images) {
      expect(img.src, `<img> sin src`).not.toBe("");
      expect(img.complete, `<img> no completó carga: ${img.src}`).toBe(true);
      expect(img.naturalWidth, `<img> con naturalWidth 0: ${img.src}`).toBeGreaterThan(0);

      const recordedStatus = imgResponses.get(img.currentSrc);
      if (recordedStatus !== undefined) {
        expect(recordedStatus, `<img> respondió ${String(recordedStatus)}: ${img.currentSrc}`).toBe(
          200,
        );
      } else {
        const res = await request.get(img.currentSrc);
        expect(res.status(), `<img> respondió ${String(res.status())}: ${img.currentSrc}`).toBe(
          200,
        );
      }
    }
  });
});
