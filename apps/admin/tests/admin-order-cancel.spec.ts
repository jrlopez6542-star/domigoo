import { expect, test, type Page } from "@playwright/test";

type Role = "SUPERADMIN" | "OPERATIONS" | "SECURITY" | "REVIEWER";

const ORDER_ID = "0b6f3c1e-1d2a-4b7c-8e9f-123456789abc";

type CancelState = {
  status: string;
  cancelBodies: Array<{ reason?: string }>;
  cancelStatusCode: number;
};

async function mockSession(page: Page, role: Role, state: CancelState) {
  await page.route("**/api/proxy/**", async (route) => {
    const url = route.request().url();
    const method = route.request().method();
    const json = (status: number, body: unknown) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.endsWith("/auth/login")) {
      return json(200, { id: `usr-${role.toLowerCase()}-cancel`, email: "ops@example.invalid" });
    }
    if (url.endsWith("/admin/me")) {
      return json(200, { role });
    }
    if (url.endsWith("/admin/stats")) {
      return json(200, {
        ordersByStatus: { ACCEPTED: 1 },
        eligibleCouriers: 1,
        medianAcceptSeconds: 10,
        openIncidents: 0,
      });
    }
    if (url.endsWith(`/admin/orders/${ORDER_ID}`) && method === "GET") {
      return json(200, {
        id: ORDER_ID,
        referenceCode: "DOM-CANCEL-1",
        status: state.status,
        foodAmountCop: 25000,
        deliveryFeeCop: 6000,
        paymentMethod: "CASH",
        customerName: null,
        customerPhone: null,
        dropoffAddress: null,
        assignedCourierId: null,
        events: [],
      });
    }
    if (url.endsWith(`/admin/orders/${ORDER_ID}/cancel`) && method === "POST") {
      state.cancelBodies.push(route.request().postDataJSON() as { reason?: string });
      if (state.cancelStatusCode !== 201) {
        return json(state.cancelStatusCode, {
          message: "No se puede cancelar el pedido en este estado",
        });
      }
      state.status = "CANCELLED_ADMIN";
      return json(201, {
        id: ORDER_ID,
        fromStatus: "ACCEPTED",
        toStatus: "CANCELLED_ADMIN",
        status: "CANCELLED_ADMIN",
      });
    }
    return route.fulfill({ status: 204, body: "" });
  });
}

async function login(page: Page) {
  await page.goto("/", { waitUntil: "networkidle" });
  await page.getByLabel(/Correo o teléfono/i).fill("ops@example.invalid");
  await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
  await page.getByRole("button", { name: "Entrar" }).click();
  await expect(page.getByTestId("admin-session")).toBeVisible();
}

async function expectNoOverflow(page: Page) {
  const o = await page.evaluate(() => ({
    s: document.documentElement.scrollWidth,
    c: document.documentElement.clientWidth,
  }));
  expect(o.s).toBeLessThanOrEqual(o.c);
}

test.describe("Admin: cancelar pedido (SUPERADMIN/OPERATIONS), con motivo y confirmación", () => {
  for (const role of ["SUPERADMIN", "OPERATIONS"] as const) {
    test(`${role} consulta, confirma con motivo y cancela; el estado pasa a Cancelado por operaciones`, async ({
      page,
    }) => {
      const state: CancelState = { status: "ACCEPTED", cancelBodies: [], cancelStatusCode: 201 };
      await mockSession(page, role, state);
      await login(page);

      await expect(page.getByTestId("admin-order-cancel")).toBeVisible();
      await page.getByLabel("Identificador del pedido").fill(ORDER_ID);
      await page.getByTestId("admin-order-lookup-btn").click();
      await expect(page.getByTestId("admin-order-summary")).toContainText("DOM-CANCEL-1");
      await expect(page.getByTestId("admin-order-summary")).toContainText("Domiciliario asignado");

      const cancelBtn = page.getByTestId("admin-order-cancel-btn");
      await expect(cancelBtn).toBeVisible();
      expect((await cancelBtn.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await cancelBtn.click();

      const confirmBtn = page.getByTestId("admin-order-confirm-cancel-btn");
      await expect(confirmBtn).toBeDisabled();
      expect(state.cancelBodies).toEqual([]);
      await page.getByLabel("Motivo de cancelación").fill("   ");
      await expect(confirmBtn).toBeDisabled();

      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 });
        await expectNoOverflow(page);
      }

      await page.getByLabel("Motivo de cancelación").fill("Incidente reportado por el restaurante");
      await expect(confirmBtn).toBeEnabled();
      await confirmBtn.click();

      await expect(page.getByRole("status")).toContainText("Cancelado por operaciones");
      expect(state.cancelBodies).toEqual([{ reason: "Incidente reportado por el restaurante" }]);
      await expect(page.getByTestId("admin-order-summary")).toContainText(
        "Cancelado por operaciones",
      );
      await expect(page.getByTestId("admin-order-cancel-btn")).toHaveCount(0);
      await expect(page.getByTestId("admin-order-not-cancellable")).toBeVisible();
    });
  }

  test("un pedido DELIVERED se consulta pero no ofrece cancelar", async ({ page }) => {
    const state: CancelState = { status: "DELIVERED", cancelBodies: [], cancelStatusCode: 201 };
    await mockSession(page, "OPERATIONS", state);
    await login(page);
    await page.getByLabel("Identificador del pedido").fill(ORDER_ID);
    await page.getByTestId("admin-order-lookup-btn").click();
    await expect(page.getByTestId("admin-order-summary")).toContainText("Entregado");
    await expect(page.getByTestId("admin-order-not-cancellable")).toBeVisible();
    await expect(page.getByTestId("admin-order-cancel-btn")).toHaveCount(0);
    expect(state.cancelBodies).toEqual([]);
  });

  test("muestra el error de la API (422) sin cambiar el estado mostrado", async ({ page }) => {
    const state: CancelState = { status: "ACCEPTED", cancelBodies: [], cancelStatusCode: 422 };
    await mockSession(page, "SUPERADMIN", state);
    await login(page);
    await page.getByLabel("Identificador del pedido").fill(ORDER_ID);
    await page.getByTestId("admin-order-lookup-btn").click();
    await page.getByTestId("admin-order-cancel-btn").click();
    await page.getByLabel("Motivo de cancelación").fill("Prueba de error");
    await page.getByTestId("admin-order-confirm-cancel-btn").click();
    await expect(page.locator(".adm-alert--error")).toContainText(
      "No se puede cancelar el pedido en este estado",
    );
    await expect(page.getByTestId("admin-order-summary")).toContainText("Domiciliario asignado");
  });

  test("el botón 'Volver' cierra la confirmación sin enviar nada", async ({ page }) => {
    const state: CancelState = { status: "AT_PICKUP", cancelBodies: [], cancelStatusCode: 201 };
    await mockSession(page, "OPERATIONS", state);
    await login(page);
    await page.getByLabel("Identificador del pedido").fill(ORDER_ID);
    await page.getByTestId("admin-order-lookup-btn").click();
    await page.getByTestId("admin-order-cancel-btn").click();
    await page.getByLabel("Motivo de cancelación").fill("Texto a descartar");
    await page.getByTestId("admin-order-cancel-back-btn").click();
    await expect(page.getByTestId("admin-order-cancel-confirm")).toHaveCount(0);
    await expect(page.getByTestId("admin-order-cancel-btn")).toBeVisible();
    expect(state.cancelBodies).toEqual([]);
  });

  for (const role of ["SECURITY", "REVIEWER"] as const) {
    test(`${role} no ve la cancelación de pedidos`, async ({ page }) => {
      const state: CancelState = { status: "ACCEPTED", cancelBodies: [], cancelStatusCode: 201 };
      await mockSession(page, role, state);
      await login(page);
      await expect(page.getByTestId("admin-order-cancel")).toHaveCount(0);
      await expect(page.getByTestId("admin-order-cancel-btn")).toHaveCount(0);
    });
  }
});
