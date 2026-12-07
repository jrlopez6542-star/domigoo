import { expect, test } from "@playwright/test";

test.describe("LEGAL-IMPLEMENT-001 — Política pública y aviso separado", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`/privacidad a ${String(viewport.width)}px no muestra borradores, respeta la versión y no desborda`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/privacidad?documento=identificador-que-no-puede-ser-vigente");
      await expect(page.getByTestId("legal-document-unavailable")).toBeVisible();
      await expect(page.getByTestId("legal-document-meta")).toHaveCount(0);
      await expect(page.getByTestId("legal-draft-banner")).toHaveCount(0);
      await expect(page.getByTestId("legal-pending-field")).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(1);
      await expect(page.locator('footer a[href="/privacidad"]')).toContainText(
        "Política de Privacidad",
      );

      await page.goto("/restaurante?modo=registro");
      await expect(
        page.locator('[data-testid="register-consents"] a[href="/privacidad"]'),
      ).toBeVisible();
      await page.goto("/legal/privacidad?documento=identificador-que-no-puede-ser-vigente");
      await expect(page).toHaveURL(/\/legal\/privacidad\?/);
      await expect(
        page.getByRole("heading", { name: "Aviso de privacidad", exact: true }),
      ).toBeVisible();
    });
  }
});
