import { expect, test } from "@playwright/test";

test.describe("ORDEN 039 — Ruta pública /privacidad en 390px y 360px", () => {
  for (const viewport of [
    { name: "390px", width: 390, height: 844 },
    { name: "360px", width: 360, height: 780 },
  ]) {
    test(`/privacidad carga sin sesión en ${viewport.name}, muestra borrador, versión, vigencia pendiente, campos pendientes y enlaces a /privacidad sin desborde`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: viewport.width, height: viewport.height });

      // 1) /privacidad carga directamente sin sesión
      await page.goto("/privacidad", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/privacidad$/);

      // Política completa visible
      await expect(
        page.getByRole("heading", {
          level: 1,
          name: /Política de Tratamiento de Datos Personales de DOMIGOO/i,
        }),
      ).toBeVisible();

      // Banner de borrador en revisión legal
      await expect(page.getByTestId("legal-draft-banner")).toContainText(
        "Borrador en revisión legal",
      );

      // Versión y vigencia pendiente tomadas del documento
      await expect(page.getByTestId("legal-document-version")).toContainText(
        "Versión 0.1 (borrador)",
      );
      await expect(page.getByTestId("legal-document-effective")).toContainText("Pendiente");

      // Al menos un campo pendiente marcado visualmente como pendiente (<mark data-testid="legal-pending-field">)
      const pendingFields = page.getByTestId("legal-pending-field");
      const pendingCount = await pendingFields.count();
      expect(pendingCount).toBeGreaterThanOrEqual(5);

      const firstPendingText = await pendingFields.first().textContent();
      expect(firstPendingText).toMatch(/^\[.+\]$/);
      const firstPendingMeta = await pendingFields.first().evaluate((el) => {
        const style = getComputedStyle(el);
        return {
          tagName: el.tagName,
          borderStyle: style.borderTopStyle,
        };
      });
      expect(firstPendingMeta.tagName).toBe("MARK");
      expect(firstPendingMeta.borderStyle).toBe("dashed");

      // Cero desborde horizontal en móvil
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);

      // Enlace del pie apunta a /privacidad
      const footerPrivacyLink = page.locator('footer a[href="/privacidad"]');
      await expect(footerPrivacyLink).toHaveCount(1);
      await expect(footerPrivacyLink).toContainText("Política de Privacidad");

      // 2) Enlace del registro (restaurante) apunta a /privacidad
      await page.goto("/restaurante?modo=registro", { waitUntil: "domcontentloaded" });
      const registerPrivacyLink = page.locator(
        '[data-testid="register-consents"] a[href="/privacidad"]',
      );
      await expect(registerPrivacyLink).toBeVisible();
      await expect(registerPrivacyLink).toContainText("Política de Privacidad");

      // 3) Ruta heredada /legal/privacidad redirige a /privacidad sin exigir sesión
      await page.goto("/legal/privacidad", { waitUntil: "domcontentloaded" });
      await expect(page).toHaveURL(/\/privacidad$/);
      await expect(page.getByTestId("legal-draft-banner")).toContainText(
        "Borrador en revisión legal",
      );
    });
  }
});
