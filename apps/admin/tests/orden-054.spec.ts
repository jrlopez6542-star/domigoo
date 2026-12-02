import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

type Role = "SUPERADMIN" | "OPERATIONS" | "SECURITY" | "REVIEWER";

type MockRestaurantBranch = {
  id: string;
  name: string;
  addressLine: string;
  hasLocation: boolean;
  hasHours: boolean;
  status: string;
};

type MockRestaurant = {
  id: string;
  tradeName: string;
  legalName: string;
  nit: string;
  email: string;
  phoneE164: string;
  status: "PENDING_REVIEW" | "DRAFT" | "ACTIVE";
  createdAt: string;
  branches: MockRestaurantBranch[];
};

type InboxState = {
  restaurants: MockRestaurant[];
  activateCalls: string[];
  returnCalls: Array<{ id: string; reason?: string }>;
  delayActionMs: number;
};

function makeInitialRestaurants(): MockRestaurant[] {
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString();
  const oneHourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
  return [
    {
      id: "rest-054-1",
      tradeName: "Arepas La Sabana",
      legalName: "Arepas La Sabana S.A.S.",
      nit: "900540001-1",
      email: "arepas-sabana@example.invalid",
      phoneE164: "+573001110541",
      status: "PENDING_REVIEW",
      createdAt: twoHoursAgo,
      branches: [
        {
          id: "branch-054-1",
          name: "Sede Parque Principal",
          addressLine: "Carrera 4 # 5-18, Sopó",
          hasLocation: true,
          hasHours: true,
          status: "ACTIVE",
        },
      ],
    },
    {
      id: "rest-054-2",
      tradeName: "Cafetería El Roble",
      legalName: "Cafetería El Roble Ltda.",
      nit: "900540002-2",
      email: "cafeteria-roble@example.invalid",
      phoneE164: "+573001110542",
      status: "PENDING_REVIEW",
      createdAt: oneHourAgo,
      branches: [
        {
          id: "branch-054-2",
          name: "Sucursal Norte",
          addressLine: "Calle 8 # 2-40, Sopó",
          hasLocation: false,
          hasHours: false,
          status: "DRAFT",
        },
      ],
    },
  ];
}

async function mockAdminInbox(page: Page, role: Role, state: InboxState) {
  await page.route("**/api/proxy/**", async (route) => {
    const reqUrl = new URL(route.request().url());
    const method = route.request().method();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

    if (reqUrl.pathname.endsWith("/auth/login") && method === "POST") {
      return json(200, {
        id: `usr-${role.toLowerCase()}-054`,
        email: `${role.toLowerCase()}-054@example.invalid`,
      });
    }
    if (reqUrl.pathname.endsWith("/admin/me") && method === "GET") {
      return json(200, { role });
    }
    if (reqUrl.pathname.endsWith("/admin/stats") && method === "GET") {
      return json(200, {
        ordersByStatus: { ACCEPTED: 1 },
        eligibleCouriers: 2,
        medianAcceptSeconds: 20,
        openIncidents: 0,
      });
    }
    if (reqUrl.pathname.endsWith("/admin/restaurants") && method === "GET") {
      const status = reqUrl.searchParams.get("status") ?? "PENDING_REVIEW";
      const filtered = state.restaurants.filter((item) => item.status === status);
      return json(200, { restaurants: filtered, nextCursor: null });
    }
    const activateMatch = /\/admin\/restaurants\/([^/]+)\/activate$/.exec(reqUrl.pathname);
    if (activateMatch && method === "POST") {
      const id = decodeURIComponent(activateMatch[1] ?? "");
      if (state.delayActionMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.delayActionMs));
      }
      state.activateCalls.push(id);
      const target = state.restaurants.find((item) => item.id === id);
      if (target) {
        target.status = "ACTIVE";
      }
      return json(201, { status: "ACTIVE" });
    }
    const returnMatch = /\/admin\/restaurants\/([^/]+)\/return$/.exec(reqUrl.pathname);
    if (returnMatch && method === "POST") {
      const id = decodeURIComponent(returnMatch[1] ?? "");
      const body = route.request().postDataJSON() as { reason?: string };
      if (state.delayActionMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, state.delayActionMs));
      }
      state.returnCalls.push({ id, ...(body.reason !== undefined ? { reason: body.reason } : {}) });
      const target = state.restaurants.find((item) => item.id === id);
      if (target) {
        target.status = "DRAFT";
      }
      return json(201, { status: "DRAFT", reviewNote: body.reason ?? "" });
    }
    return route.fulfill({ status: 204, body: "" });
  });
}

async function login(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByLabel(/Correo o teléfono/i).fill("ops-054@example.invalid");
  await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("admin-session")).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
}

async function maybeCaptureShot(page: Page, filename: string) {
  const dir = process.env["ORDEN054_SHOTS_DIR"];
  if (!dir) {
    return;
  }
  await page.screenshot({ path: path.join(dir, filename), fullPage: false });
}

test.describe("ORDEN 054 — Bandeja admin de restaurantes en revisión (390px y 360px)", () => {
  for (const role of ["SUPERADMIN", "OPERATIONS"] as const) {
    test(`${role} ve la bandeja, activa con confirmación y devuelve con motivo sin doble envío`, async ({
      page,
    }) => {
      const state: InboxState = {
        restaurants: makeInitialRestaurants(),
        activateCalls: [],
        returnCalls: [],
        delayActionMs: 250,
      };
      await page.setViewportSize({ width: 390, height: 844 });
      await mockAdminInbox(page, role, state);
      await login(page);

      const navRestaurants = page.getByTestId("nav-restaurants");
      await expect(navRestaurants).toBeVisible();
      await navRestaurants.click();

      const section = page.getByTestId("section-restaurants");
      await expect(section).toBeVisible();
      await section.scrollIntoViewIfNeeded();

      const card1 = page.getByTestId("admin-restaurant-card-rest-054-1");
      const card2 = page.getByTestId("admin-restaurant-card-rest-054-2");
      await expect(card1).toContainText("Arepas La Sabana");
      await expect(card1).toContainText("900540001-1");
      await expect(card1).toContainText("+573001110541");
      await expect(card1).toContainText("arepas-sabana@example.invalid");
      await expect(page.getByTestId("admin-restaurant-age-rest-054-1")).toContainText("hace 2 h");

      await expect(card2).toContainText("Cafetería El Roble");
      await expect(card2).toContainText("Sin ubicación");
      await expect(card2).toContainText("Sin horarios");

      // Verificar objetivos táctiles >= 44x44 y sin desbordamiento en 390px y 360px
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoOverflow(page);
        for (const testId of [
          "admin-restaurants-refresh-btn",
          "admin-restaurant-activate-btn-rest-054-1",
          "admin-restaurant-return-btn-rest-054-1",
        ]) {
          const box = await page.getByTestId(testId).boundingBox();
          expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
          expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
        }
        if (role === "OPERATIONS") {
          await section.scrollIntoViewIfNeeded();
          await maybeCaptureShot(page, `orden-054-bandeja-${String(width)}px.png`);
        }
      }

      await page.setViewportSize({ width: 390, height: 844 });

      // Flujo Activar con diálogo de confirmación accesible
      await page.getByTestId("admin-restaurant-activate-btn-rest-054-1").click();
      const activateDialog = page.getByTestId("admin-restaurant-activate-dialog");
      await expect(activateDialog).toHaveAttribute("role", "dialog");
      await expect(activateDialog).toHaveAttribute("aria-modal", "true");
      await expect(activateDialog).toContainText(
        "¿Activar Arepas La Sabana? Podrá recibir y publicar domicilios",
      );
      if (role === "OPERATIONS") {
        await maybeCaptureShot(page, "orden-054-dialogo-activar-390px.png");
      }

      const confirmActivateBtn = page.getByTestId("admin-restaurant-confirm-activate-btn");
      expect((await confirmActivateBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);

      // Clic y verificación de bloqueo en curso (sin doble envío)
      await confirmActivateBtn.click();
      await expect(confirmActivateBtn).toBeDisabled();
      await expect(activateDialog).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText("Arepas La Sabana activado");
      expect(state.activateCalls).toEqual(["rest-054-1"]);
      await expect(card1).toHaveCount(0);

      // Flujo Devolver con motivo obligatorio (5..300) y contador de 300
      await page.getByTestId("admin-restaurant-return-btn-rest-054-2").click();
      const returnDialog = page.getByTestId("admin-restaurant-return-dialog");
      await expect(returnDialog).toHaveAttribute("role", "dialog");
      await expect(returnDialog).toHaveAttribute("aria-modal", "true");
      const reasonInput = page.getByTestId("admin-restaurant-return-reason-input");
      const counter = page.getByTestId("admin-restaurant-return-counter");
      const confirmReturnBtn = page.getByTestId("admin-restaurant-confirm-return-btn");

      await expect(counter).toHaveText("0/300");
      await expect(confirmReturnBtn).toBeDisabled();

      await reasonInput.fill("1234");
      await expect(counter).toHaveText("4/300");
      await expect(confirmReturnBtn).toBeDisabled();

      const motivo = "Completa la ubicación y los horarios de Sucursal Norte";
      await reasonInput.fill(motivo);
      await expect(counter).toHaveText(`${String(motivo.length)}/300`);
      await expect(confirmReturnBtn).toBeEnabled();

      await page.setViewportSize({ width: 360, height: 844 });
      await expectNoOverflow(page);
      if (role === "OPERATIONS") {
        await maybeCaptureShot(page, "orden-054-dialogo-devolver-360px.png");
      }

      await confirmReturnBtn.click();
      await expect(confirmReturnBtn).toBeDisabled();
      await expect(returnDialog).toHaveCount(0);
      await expect(page.getByRole("status")).toContainText(
        "Cafetería El Roble devuelto a borrador",
      );
      expect(state.returnCalls).toEqual([{ id: "rest-054-2", reason: motivo }]);

      // Estado vacío exacto tras vaciar la bandeja
      await expect(page.getByTestId("admin-restaurants-empty")).toHaveText(
        "No hay restaurantes en revisión.",
      );
    });
  }

  test("ORDEN 054b: Cargar más anexa restaurantes nuevos e ignora ids ya presentes (390px y 360px)", async ({
    page,
  }) => {
    const initial = makeInitialRestaurants();
    const first = initial[0];
    const second = initial[1];
    if (!first || !second) {
      throw new Error("Fixture de prueba incompleto");
    }

    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const method = route.request().method();
      const json = (status: number, body: unknown) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

      if (reqUrl.pathname.endsWith("/auth/login") && method === "POST") {
        return json(200, { id: "usr-ops-054b", email: "ops-054@example.invalid" });
      }
      if (reqUrl.pathname.endsWith("/admin/me") && method === "GET") {
        return json(200, { role: "OPERATIONS" });
      }
      if (reqUrl.pathname.endsWith("/admin/stats") && method === "GET") {
        return json(200, {
          ordersByStatus: {},
          eligibleCouriers: 1,
          medianAcceptSeconds: null,
          openIncidents: 0,
        });
      }
      if (reqUrl.pathname.endsWith("/admin/restaurants") && method === "GET") {
        const cursor = reqUrl.searchParams.get("cursor");
        if (!cursor) {
          return json(200, { restaurants: [first], nextCursor: "cursor-page-2" });
        }
        // Defensa en profundidad: aunque llegara un id repetido junto a uno nuevo, no debe duplicarse
        return json(200, { restaurants: [first, second], nextCursor: null });
      }
      return route.fulfill({ status: 204, body: "" });
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await login(page);
    await page.getByTestId("nav-restaurants").click();

    await expect(page.getByTestId("admin-restaurant-card-rest-054-1")).toHaveCount(1);
    const loadMoreBtn = page.getByTestId("admin-restaurants-load-more");
    await expect(loadMoreBtn).toBeVisible();
    expect((await loadMoreBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
    await loadMoreBtn.click();

    await expect(page.getByTestId("admin-restaurant-card-rest-054-1")).toHaveCount(1);
    await expect(page.getByTestId("admin-restaurant-card-rest-054-2")).toHaveCount(1);
    await expect(loadMoreBtn).toHaveCount(0);

    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      await expectNoOverflow(page);
    }
  });

  for (const role of ["REVIEWER", "SECURITY"] as const) {
    test(`${role} no ve la sección Restaurantes ni su enlace de navegación`, async ({ page }) => {
      const state: InboxState = {
        restaurants: makeInitialRestaurants(),
        activateCalls: [],
        returnCalls: [],
        delayActionMs: 0,
      };
      await page.setViewportSize({ width: 360, height: 844 });
      await mockAdminInbox(page, role, state);
      await login(page);
      await expect(page.getByTestId("nav-restaurants")).toHaveCount(0);
      await expect(page.getByTestId("section-restaurants")).toHaveCount(0);
      await expectNoOverflow(page);
    });
  }
});
