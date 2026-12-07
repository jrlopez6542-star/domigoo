import { CONTACT_NOTICE_MOCK, RESTAURANT_TERMS_MOCK } from "./contact-fixture";
import { expect, test } from "@playwright/test";

const branchId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";
const bikeId = "33333333-3333-4333-8333-333333333333";
const motorcycleId = "44444444-4444-4444-8444-444444444444";

for (const width of [390, 360]) {
  test(`ORDEN 063: selección y publicación directa a ${String(width)}px`, async ({
    page,
  }, testInfo) => {
    await page.setViewportSize({ width, height: 840 });
    let requestBody: unknown = null;
    let quotedBody: unknown = null;
    let hasCandidates = false;
    const accepted = {
      id: orderId,
      referenceCode: "DEMO063",
      status: "ACCEPTED",
      branchName: "Principal",
      deliveryFeeCop: 6000,
      courier: { displayName: "Ana P.", vehicleType: "BICYCLE" },
    };
    await page.route("**/api/proxy/**", async (route) => {
      const req = route.request();
      const path = new URL(req.url()).pathname.replace("/api/proxy/", "");
      const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
      if (path.endsWith("/legal-documents/current/ORDER_CONTACT_NOTICE"))
        return json(CONTACT_NOTICE_MOCK);
      if (path.endsWith("/legal-documents/current/TERMS_RESTAURANT"))
        return json(RESTAURANT_TERMS_MOCK);
      if (path === "auth/me") {
        return json({
          id: "demo-user",
          email: "demo@example.invalid",
          status: "ACTIVE",
          activeRole: "RESTAURANT",
        });
      }
      if (path === "branches/mine") {
        return json({
          branches: [
            {
              id: branchId,
              restaurantId: "demo",
              restaurantName: "Restaurante Demo",
              establishmentName: "Local",
              name: "Principal",
              addressLine: "Calle de prueba",
              status: "ACTIVE",
              restaurantStatus: "ACTIVE",
              membershipRole: "OWNER",
            },
          ],
        });
      }
      if (path === `branches/${branchId}/couriers`) {
        return json(
          hasCandidates
            ? [
                { courierId: bikeId, ...accepted.courier, distanceBucketMeters: 1200 },
                {
                  courierId: motorcycleId,
                  displayName: "Carlos L.",
                  vehicleType: "MOTORCYCLE",
                  distanceBucketMeters: 1600,
                },
              ]
            : [],
        );
      }
      if (path === "orders/mine") return json({ orders: requestBody ? [accepted] : [] });
      if (path.endsWith("/site"))
        return json({ branchId: branchId, longitude: -73.9125, latitude: 4.9652 });
      if (path === "tariffs/quote") {
        quotedBody = req.postDataJSON();
        return json({ deliveryFeeCop: 6000, distanceMeters: 1800 });
      }
      if (path === "orders" && req.method() === "POST")
        return json({ id: orderId, status: "DRAFT" }, 201);
      if (path === `orders/${orderId}/publish`) {
        requestBody = req.postDataJSON();
        return json({ status: "ACCEPTED" });
      }
      if (path === `orders/${orderId}`) return json(accepted);
      return json({});
    });

    await page.goto("/restaurante/nuevo-domicilio");

    await expect(page.getByRole("button", { name: "Confirmar ubicación" })).toBeDisabled();
    await page.getByLabel("Pega las coordenadas de Google Maps").fill("4.1, -74.8");
    await page.getByRole("button", { name: "Ubicar coordenadas" }).click();
    await expect(page.getByText("Ese punto está fuera de la zona de cobertura.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Confirmar ubicación" })).toBeDisabled();
    expect(quotedBody).toBeNull();
    await page.getByLabel("Pega las coordenadas de Google Maps").fill("4.9701, -73.9180");
    await page.getByRole("button", { name: "Ubicar coordenadas" }).click();
    await page.getByRole("button", { name: "Confirmar ubicación" }).click();
    await expect(page.locator(".dg-pill", { hasText: "Tarifa mínima publicada" })).toBeVisible();
    expect(quotedBody).toMatchObject({
      origin: { longitude: -73.9125, latitude: 4.9652 },
      destination: { longitude: -73.918, latitude: 4.9701 },
    });
    await page.getByRole("button", { name: "Ajustar el pin con las flechas" }).press("ArrowUp");
    await expect(
      page.getByRole("status").filter({ hasText: "Confirma el punto de entrega" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Confirmar ubicación" }).click();
    await expect(page.locator(".dg-pill", { hasText: "Tarifa mínima publicada" })).toBeVisible();
    await page.getByTestId("wizard-step-2").click();
    await page.getByRole("button", { name: "Crear borrador" }).click();
    await expect(page.getByText("Borrador creado.")).toBeVisible();
    await page.getByTestId("wizard-step-3").click();

    await page.getByLabel("Modalidad").selectOption("DIRECT");
    await expect(page.getByText(/No hay domiciliarios disponibles cerca/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Publicar domicilio" })).toBeDisabled();
    await page.getByRole("button", { name: "Publicar para todos" }).click();
    await expect(page.getByLabel("Modalidad")).toHaveValue("OPEN");

    hasCandidates = true;
    await page.getByLabel("Modalidad").selectOption("DIRECT");
    const picker = page.getByLabel("Domiciliario de confianza");
    await expect(picker.getByRole("option", { name: /Carlos L.*Moto/ })).toHaveCount(1);
    await page.getByLabel("Buscar por nombre").fill("ana");
    await expect(picker.getByRole("option", { name: /Carlos L/ })).toHaveCount(0);
    await picker.selectOption({
      label: await picker.locator(`option[value="${bikeId}"]`).innerText(),
    });
    await expect(page.getByText(/radio de entrega más corto/)).toBeVisible();
    await expect(page.locator("body")).not.toContainText(bikeId);
    expect((await picker.boundingBox())?.height).toBeGreaterThanOrEqual(44);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.screenshot({ path: testInfo.outputPath(`orden-063-${String(width)}.png`) });

    await page.locator("#rest-customer-name").fill("Cliente Ficticio");
    await page.locator("#rest-customer-phone").fill("+573000000001");
    await page.locator("#rest-dropoff-address").fill("Calle de prueba 2");
    await page.getByTestId("customer-data-declaration-checkbox").check();
    await page.getByRole("button", { name: "Publicar domicilio" }).click();
    await expect
      .poll(() => requestBody)
      .toMatchObject({ mode: "DIRECT", courierId: bikeId, longitude: -73.918 });
    await expect(page.getByText(/Domiciliario: Ana P.*Bicicleta/).first()).toBeVisible();
  });
}
