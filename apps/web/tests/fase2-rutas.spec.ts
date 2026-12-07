import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Fase 2 (OSRM): ruta por calles y ETA del domiciliario. Datos ficticios; OSRM simulado vía proxy.
const SHOTS_DIR =
  process.env["FASE2_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "fase2-rutas");

const ORDER = {
  id: "62626262-6262-4626-8626-626262626262",
  referenceCode: "DMG-F2R",
  status: "PICKED_UP",
  restaurantName: "Asadero de prueba",
  branchName: "Sede Centro",
  pickupAddress: "Dirección ficticia 1",
  deliveryFeeCop: 6500,
  customerName: "Cliente Ficticio",
  customerPhone: "+57 310 555-0062",
  dropoffAddress: "Dirección ficticia 2",
  dropoffLongitude: -73.9119,
  dropoffLatitude: 4.9633,
};

const AVAILABLE_ROUTE = {
  state: "AVAILABLE",
  leg: "DROPOFF",
  distanceMeters: 1830,
  durationSeconds: 412,
  etaMinutes: 7,
  geometry: [
    [-73.9131, 4.9651],
    [-73.9128, 4.9642],
    [-73.9119, 4.9633],
  ],
};

async function mockCourier(page: Page, routeBody: unknown): Promise<string[]> {
  const routeCalls: string[] = [];
  await page.addInitScript(() => {
    window.localStorage.setItem("domigoo.activeRole", "COURIER");
  });
  await page.route("**/api/proxy/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
    if (pathname.endsWith("/auth/me")) {
      await json({
        id: "u-courier-f2",
        email: "domiciliario-f2@example.invalid",
        phoneE164: "+573001110062",
        status: "ACTIVE",
        mustChangePassword: false,
      });
      return;
    }
    if (pathname.endsWith("/couriers/me")) {
      await json({ id: "cour-f2", status: "APPROVED", firstName: "Carlos", lastName: "Prueba" });
      return;
    }
    if (pathname.endsWith("/couriers/assignment-policy")) {
      await json({ published: false });
      return;
    }
    if (pathname.endsWith("/offers/available")) {
      await json({ offers: [] });
      return;
    }
    if (pathname.endsWith("/orders/mine")) {
      await json({ role: "COURIER", orders: [ORDER] });
      return;
    }
    if (pathname.endsWith(`/orders/${ORDER.id}/route`)) {
      routeCalls.push(pathname);
      await json(routeBody);
      return;
    }
    await json({});
  });
  return routeCalls;
}

async function assertNoOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe("Fase 2 — ruta por calles y ETA del domiciliario", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`a ${String(viewport.width)}px muestra ETA y distancia por calles sin desborde`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const calls = await mockCourier(page, AVAILABLE_ROUTE);
      await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });
      const eta = page.getByTestId("courier-route-eta");
      await expect(eta).toHaveText("Llegada estimada a la entrega: 7 min · 1,8 km por calles");
      expect(calls.length).toBeGreaterThan(0);
      await expect(page.getByTestId("courier-route-card")).toBeVisible();
      await assertNoOverflow(page);
      mkdirSync(SHOTS_DIR, { recursive: true });
      await page.getByTestId("courier-active-order-card").screenshot({
        path: path.join(SHOTS_DIR, `ruta-disponible-${String(viewport.width)}px.png`),
      });
    });
  }

  test("sin ruta por vías muestra «Ruta no disponible» y no dibuja mapa ni línea", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await mockCourier(page, { state: "UNAVAILABLE", leg: "DROPOFF", reason: "NO_ROUTE" });
    await page.goto("/domiciliario/entrega", { waitUntil: "networkidle" });
    await expect(page.getByTestId("courier-route-eta")).toHaveText("Ruta no disponible");
    await expect(page.getByTestId("courier-route-card").locator("canvas")).toHaveCount(0);
    await expect(page.getByTestId("courier-route-card").getByRole("status")).toHaveCount(1);
    await assertNoOverflow(page);
  });
});
