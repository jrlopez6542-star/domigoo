import { expect, test, type Page } from "@playwright/test";

type Role = "SUPERADMIN" | "OPERATIONS" | "SECURITY" | "REVIEWER";

async function mockAdminRoleSession(
  page: Page,
  options: {
    role: Role;
    email: string;
    onStatsRequested?: () => void;
    dsrItems?: Array<{
      id: string;
      type: string;
      status: string;
      note: string | null;
      openedAt: string;
      closedAt: string | null;
    }>;
    verificationCases?: Array<{
      id: string;
      courierId: string;
      status: string;
      courierName: string;
      submittedAt: string;
    }>;
  },
) {
  await page.route("**/api/proxy/**", async (route) => {
    const url = route.request().url();
    if (url.endsWith("/auth/login")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          id: `usr-${options.role.toLowerCase()}-032`,
          email: options.email,
        }),
      });
      return;
    }
    if (url.endsWith("/admin/me")) {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ role: options.role }),
      });
      return;
    }
    if (url.endsWith("/admin/stats")) {
      options.onStatsRequested?.();
      if (options.role === "SUPERADMIN" || options.role === "OPERATIONS") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({
            ordersByStatus: { DELIVERED: 3 },
            eligibleCouriers: 4,
            medianAcceptSeconds: 22,
            openIncidents: 1,
          }),
        });
      } else {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            code: "ADMIN_ROLE_FORBIDDEN",
            message: "No tienes permisos para realizar esta acción",
          }),
        });
      }
      return;
    }
    if (url.endsWith("/admin/verification-cases")) {
      if (options.role === "SUPERADMIN" || options.role === "REVIEWER") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(options.verificationCases ?? []),
        });
      } else {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            code: "ADMIN_ROLE_FORBIDDEN",
            message: "No tienes permisos para realizar esta acción",
          }),
        });
      }
      return;
    }
    if (url.endsWith("/admin/data-subject-requests")) {
      if (options.role === "SUPERADMIN" || options.role === "SECURITY") {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify(options.dsrItems ?? []),
        });
      } else {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            code: "ADMIN_ROLE_FORBIDDEN",
            message: "No tienes permisos para realizar esta acción",
          }),
        });
      }
      return;
    }
    if (url.includes("/data-subject-requests/") && url.endsWith("/process")) {
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: "dsr-032-1", status: "COMPLETED", anonymizedOrders: 0 }),
      });
      return;
    }
    await route.fulfill({ status: 204, body: "" });
  });
}

async function loginAs(page: Page, email: string) {
  await page.goto("/", { waitUntil: "networkidle" });
  const identifierInput = page.getByLabel(/Correo o teléfono/i);
  const passwordInput = page.getByLabel(/Contraseña/i);
  await identifierInput.fill(email);
  await passwordInput.fill("ClavePruebaDomigoo2026");
  await expect(identifierInput).toHaveValue(email);
  await expect(passwordInput).toHaveValue("ClavePruebaDomigoo2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("admin-session")).toBeVisible();
}

async function expectNoHorizontalOverflowAtMobileWidths(page: Page) {
  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 });
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(
      overflow.scrollWidth,
      `Desborde horizontal a ${String(width)}px: scrollWidth=${String(overflow.scrollWidth)} clientWidth=${String(overflow.clientWidth)}`,
    ).toBeLessThanOrEqual(overflow.clientWidth);
  }
}

test.describe("Admin de verificación, privacidad y suscripciones por rol (M31 + ORDEN 032)", () => {
  test("muestra reconocimiento de declaración tras ingreso admin y no ofrece cobro de tarjeta", async ({
    page,
  }) => {
    await mockAdminRoleSession(page, {
      role: "SUPERADMIN",
      email: "admin-m31@example.invalid",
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

  test("rechaza ingreso de usuario sin permisos administrativos (GET /v1/admin/me -> 404)", async ({
    page,
  }) => {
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
      if (url.endsWith("/admin/me")) {
        await route.fulfill({ status: 404, contentType: "application/json", body: "{}" });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    });

    await page.goto("/");
    await page.getByLabel(/Correo o teléfono/i).fill("cliente-sin-admin@example.invalid");
    await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
    await page.getByRole("button", { name: "Entrar" }).click();

    await expect(page.locator(".adm-alert--error")).toContainText(
      "Esta cuenta no tiene permisos administrativos.",
    );
    await expect(page.getByTestId("admin-session")).toHaveCount(0);
  });

  test("SUPERADMIN entra en estadísticas, ve todas las secciones sin error 403 y sin desborde a 390px/360px", async ({
    page,
  }) => {
    await mockAdminRoleSession(page, {
      role: "SUPERADMIN",
      email: "super-032@example.invalid",
    });

    await loginAs(page, "super-032@example.invalid");
    await expect(page.locator("main")).toHaveAttribute("data-admin-role", "SUPERADMIN");
    await expect(page.locator("main")).toHaveAttribute("data-active-section", "stats");
    await expect(page.getByTestId("nav-stats")).toHaveAttribute("aria-current", "page");

    await expect(page.getByTestId("section-stats")).toBeVisible();
    await expect(page.getByTestId("admin-stats")).toBeVisible();
    await expect(page.getByTestId("section-verification")).toBeVisible();
    await expect(page.getByTestId("section-subscriptions")).toBeVisible();
    await expect(page.getByTestId("section-privacy")).toBeVisible();
    await expect(page.locator(".adm-alert--error")).toHaveCount(0);

    await expectNoHorizontalOverflowAtMobileWidths(page);
  });

  test("OPERATIONS entra en estadísticas, ve suscripciones, no ve verificación ni privacidad y sin error 403 ni desborde a 390px/360px", async ({
    page,
  }) => {
    await mockAdminRoleSession(page, {
      role: "OPERATIONS",
      email: "ops-032@example.invalid",
    });

    await loginAs(page, "ops-032@example.invalid");
    await expect(page.locator("main")).toHaveAttribute("data-admin-role", "OPERATIONS");
    await expect(page.locator("main")).toHaveAttribute("data-active-section", "stats");
    await expect(page.getByTestId("nav-stats")).toHaveAttribute("aria-current", "page");

    await expect(page.getByTestId("section-stats")).toBeVisible();
    await expect(page.getByTestId("admin-stats")).toBeVisible();
    await expect(page.getByTestId("section-subscriptions")).toBeVisible();

    await expect(page.getByTestId("nav-verification")).toHaveCount(0);
    await expect(page.getByTestId("section-verification")).toHaveCount(0);
    await expect(page.getByTestId("nav-privacy")).toHaveCount(0);
    await expect(page.getByTestId("section-privacy")).toHaveCount(0);
    await expect(page.locator(".adm-alert--error")).toHaveCount(0);

    await expectNoHorizontalOverflowAtMobileWidths(page);
  });

  test("SECURITY entra solo en privacidad/habeas data, nunca consulta /admin/stats, sin error 403 y sin desborde a 390px/360px", async ({
    page,
  }) => {
    let statsCalls = 0;
    await mockAdminRoleSession(page, {
      role: "SECURITY",
      email: "sec-032@example.invalid",
      onStatsRequested: () => {
        statsCalls += 1;
      },
      dsrItems: [
        {
          id: "dsr-032-1",
          type: "ACCESS",
          status: "OPEN",
          note: "Solicitud de prueba sintética",
          openedAt: "2026-11-30T15:00:00.000Z",
          closedAt: null,
        },
      ],
    });

    await loginAs(page, "sec-032@example.invalid");
    await expect(page.locator("main")).toHaveAttribute("data-admin-role", "SECURITY");
    await expect(page.locator("main")).toHaveAttribute("data-active-section", "privacy");
    await expect(page.getByTestId("nav-privacy")).toHaveAttribute("aria-current", "page");

    await expect(page.getByTestId("section-privacy")).toBeVisible();
    await expect(page.getByTestId("nav-legal")).toHaveCount(0);
    await expect(page.getByTestId("section-legal")).toHaveCount(0);
    await expect(page.getByTestId("dsr-list")).toContainText("Acceso a datos");

    await expect(page.getByTestId("nav-stats")).toHaveCount(0);
    await expect(page.getByTestId("section-stats")).toHaveCount(0);
    await expect(page.getByTestId("nav-verification")).toHaveCount(0);
    await expect(page.getByTestId("section-verification")).toHaveCount(0);
    await expect(page.getByTestId("nav-subscriptions")).toHaveCount(0);
    await expect(page.getByTestId("section-subscriptions")).toHaveCount(0);
    await expect(page.locator(".adm-alert--error")).toHaveCount(0);
    expect(statsCalls).toBe(0);

    await page.getByRole("button", { name: "Procesar solicitud" }).click();
    await expect(page.getByRole("status")).toContainText("Solicitud de habeas data actualizada");
    await expect(page.locator(".adm-alert--error")).toHaveCount(0);

    await expectNoHorizontalOverflowAtMobileWidths(page);
  });

  test("REVIEWER entra en verificación y ve suscripciones, nunca consulta /admin/stats, sin privacidad ni error 403 y sin desborde a 390px/360px", async ({
    page,
  }) => {
    let statsCalls = 0;
    await mockAdminRoleSession(page, {
      role: "REVIEWER",
      email: "rev-032@example.invalid",
      onStatsRequested: () => {
        statsCalls += 1;
      },
      verificationCases: [
        {
          id: "case-032-1",
          courierId: "cour-032-1",
          status: "PENDING_HUMAN",
          courierName: "Camila Prueba",
          submittedAt: "2026-11-30T15:00:00.000Z",
        },
      ],
    });

    await loginAs(page, "rev-032@example.invalid");
    await expect(page.locator("main")).toHaveAttribute("data-admin-role", "REVIEWER");
    await expect(page.locator("main")).toHaveAttribute("data-active-section", "verification");
    await expect(page.getByTestId("nav-verification")).toHaveAttribute("aria-current", "page");

    await expect(page.getByTestId("section-verification")).toBeVisible();
    await expect(page.getByTestId("verification-cases-list")).toContainText("Camila Prueba");
    await expect(page.getByTestId("section-subscriptions")).toBeVisible();

    await expect(page.getByTestId("nav-stats")).toHaveCount(0);
    await expect(page.getByTestId("section-stats")).toHaveCount(0);
    await expect(page.getByTestId("nav-privacy")).toHaveCount(0);
    await expect(page.getByTestId("section-privacy")).toHaveCount(0);
    await expect(page.locator(".adm-alert--error")).toHaveCount(0);
    expect(statsCalls).toBe(0);

    await expectNoHorizontalOverflowAtMobileWidths(page);
  });

  test("muestra mensaje claro en español si una acción responde 403 ADMIN_ROLE_FORBIDDEN", async ({
    page,
  }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/login")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: "usr-ops-403", email: "ops-403@example.invalid" }),
        });
        return;
      }
      if (url.endsWith("/admin/me")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ role: "OPERATIONS" }),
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
      if (url.includes("/admin/declarations/")) {
        await route.fulfill({
          status: 403,
          contentType: "application/json",
          body: JSON.stringify({
            code: "ADMIN_ROLE_FORBIDDEN",
            message: "No tienes permisos para realizar esta acción",
          }),
        });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    });

    await loginAs(page, "ops-403@example.invalid");
    await page.getByLabel(/ID de declaración/i).fill("decl-032-403");
    await page.getByLabel(/Referencia o nota/i).fill("Verificación sintética");
    await page.getByRole("button", { name: "Reconocer declaración de pago" }).click();

    await expect(page.locator(".adm-alert--error")).toContainText(
      "No tienes permisos para realizar esta acción",
    );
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

test("catálogo legal: solo superadministración y lectura sin publicar documentos", async ({
  page,
}) => {
  const requestedMethods: string[] = [];
  await page.route("**/api/legal/catalog", async (route) => {
    requestedMethods.push(route.request().method());
    await route.fulfill({
      json: {
        package: {
          version: "1.0",
          status: "NO_VIGENTE",
          documents: [
            { code: "LEG-009", title: "Política interna de retención", access: "INTERNO" },
          ],
        },
        current: { state: "AVAILABLE", documents: [{ kind: "TERMS", version: "0.1" }] },
        history: {
          state: "AVAILABLE",
          documents: [
            {
              kind: "TERMS",
              version: "0.0",
              status: "RETIRED",
              effectiveFrom: null,
              current: false,
            },
          ],
          truncated: false,
        },
      },
    });
  });
  await mockAdminRoleSession(page, { role: "SUPERADMIN", email: "super-legal@example.com" });
  await loginAs(page, "super-legal@example.com");
  await page.getByTestId("nav-legal").click();
  const section = page.getByTestId("section-legal");
  await expect(section).toBeVisible();
  expect(requestedMethods).toEqual([]);
  await section.getByRole("button", { name: "Consultar catálogo legal" }).click();
  await expect(section.getByRole("heading", { name: "Paquete 1.0 · No vigente" })).toBeVisible();
  await expect(section.getByText("LEG-009 · Política interna de retención")).toBeVisible();
  await expect(section.getByRole("list", { name: "Versiones vigentes" })).toContainText("0.1");
  await expect(section.getByRole("list", { name: "Historial de versiones" })).toContainText(
    "Retirado",
  );
  await expect(section.getByRole("button", { name: /publicar|activar|subir|crear/i })).toHaveCount(
    0,
  );
  expect(requestedMethods).toEqual(["GET"]);
  await expectNoHorizontalOverflowAtMobileWidths(page);
});
