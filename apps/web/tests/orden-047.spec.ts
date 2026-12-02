import path from "node:path";
import { expect, test } from "@playwright/test";

// Capturas opcionales fuera del repositorio: L4A_SHOTS_DIR=/ruta/absoluta
const SHOTS_DIR = process.env["L4A_SHOTS_DIR"];

const DOCS = [
  { id: "11111111-1111-4111-8111-111111111111", kind: "TERMS", version: "2026-02" },
  { id: "22222222-2222-4222-8222-222222222222", kind: "PRIVACY_NOTICE", version: "2026-02" },
  { id: "33333333-3333-4333-8333-333333333333", kind: "DOCUMENT_PROCESSING", version: "2026-02" },
];

test.describe("ORDEN 047 (L4-A) - textos sin afirmación de cumplimiento ni 'datos sensibles'", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`cuenta del cliente y registro de domiciliario a ${String(viewport.width)}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      let session = false;
      await page.route("**/api/proxy/**", async (route) => {
        const url = route.request().url();
        const json = (body: unknown, status = 200) =>
          route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
        if (url.endsWith("/auth/me")) {
          return session
            ? json({
                id: "usr-l4a-cli",
                email: "cliente-l4a@example.invalid",
                status: "ACTIVE",
                activeRole: "CUSTOMER",
              })
            : json({}, 401);
        }
        if (url.includes("/legal-documents/current")) {
          return json({ documents: DOCS.map((d) => ({ ...d, contentHash: "a".repeat(64) })) });
        }
        return json({});
      });

      // Registro de domiciliario: casilla de documentos de verificación.
      await page.goto("/domiciliario?modo=registro", { waitUntil: "networkidle" });
      const consents = page.getByTestId("register-consents");
      await expect(consents).toContainText(
        "Autorizo el tratamiento de mis documentos de verificación",
      );
      await expect(consents).not.toContainText(/datos sensibles/i);
      if (SHOTS_DIR) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, `047-registro-domiciliario-${String(viewport.width)}.png`),
          fullPage: true,
        });
      }

      // Cuenta del cliente: sin "conforme a la Ley 1581".
      session = true;
      await page.goto("/cliente/cuenta", { waitUntil: "networkidle" });
      const screen = page.getByTestId("cliente-cuenta-screen");
      await expect(screen).toContainText("Tus aceptaciones quedaron registradas con la versión");
      await expect(screen).not.toContainText(/Ley 1581/);
      await expect(screen).not.toContainText(/conforme a/i);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
      ).toBe(true);
      if (SHOTS_DIR) {
        await page.screenshot({
          path: path.join(SHOTS_DIR, `047-cuenta-cliente-${String(viewport.width)}.png`),
          fullPage: true,
        });
      }
    });
  }

  test("tarifa del cliente: aclara que es la mínima y que el valor final es acordado", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      const json = (body: unknown) =>
        route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(body) });
      if (url.endsWith("/auth/me")) {
        return json({
          id: "usr-l4a-cli",
          email: "cliente-l4a@example.invalid",
          status: "ACTIVE",
          activeRole: "CUSTOMER",
        });
      }
      if (url.endsWith("/tariffs/quote")) {
        return json({ deliveryFeeCop: 6000, distanceMeters: 1800 });
      }
      return json({});
    });
    await page.goto("/cliente/tarifa", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Calcular tarifa" }).click();
    await expect(page.getByRole("status")).toContainText("Tarifa mínima del domicilio: $6.000 COP");
    await expect(page.getByTestId("quote-minimum-note")).toContainText("nunca menor");
    if (SHOTS_DIR) {
      await page.screenshot({
        path: path.join(SHOTS_DIR, "040-tarifa-cliente-390.png"),
        fullPage: true,
      });
    }
  });
});
