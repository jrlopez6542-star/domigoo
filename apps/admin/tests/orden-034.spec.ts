import { expect, test } from "@playwright/test";

test.describe("ORDEN 034 (D11a) - Motivo de última decisión en bandeja de verificación (390px y 360px)", () => {
  test("REVIEWER ve motivo solo en casos con lastDecision y sin desborde horizontal a 390px y 360px", async ({
    page,
  }) => {
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      if (url.endsWith("/auth/login")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ id: "usr-rev-034", email: "revisor-034@example.invalid" }),
        });
        return;
      }
      if (url.endsWith("/admin/me")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ role: "REVIEWER" }),
        });
        return;
      }
      if (url.endsWith("/admin/verification-cases")) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify([
            {
              id: "case-034-sin-decision",
              courierId: "cour-034-1",
              status: "PENDING_HUMAN",
              courierName: "Valeria Prueba",
              submittedAt: "2026-11-30T14:00:00.000Z",
              lastDecision: null,
            },
            {
              id: "case-034-con-decision",
              courierId: "cour-034-2",
              status: "PENDING_HUMAN",
              courierName: "Santiago Prueba",
              submittedAt: "2026-11-30T15:10:00.000Z",
              lastDecision: {
                decision: "NEEDS_CHANGES",
                reasonCode: "SOAT_BORROSO",
                comment: "Adjuntar fotografía legible del SOAT vigente en Tocancipá",
                decidedAt: "2026-11-30T16:20:00.000Z",
              },
            },
          ]),
        });
        return;
      }
      await route.fulfill({ status: 204, body: "" });
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await page.getByLabel(/Correo o teléfono/i).fill("revisor-034@example.invalid");
    await page.getByLabel(/Contraseña/i).fill("ClavePruebaDomigoo2026");
    await page.getByRole("button", { name: "Entrar" }).click();
    await expect(page.getByTestId("admin-session")).toBeVisible();

    const list = page.getByTestId("verification-cases-list");
    await expect(list).toBeVisible();

    // Caso SIN última decisión: NO debe mostrar la palabra "Motivo"
    const caseWithoutDecision = page.getByTestId("verification-case-item-case-034-sin-decision");
    await expect(caseWithoutDecision).toBeVisible();
    await expect(caseWithoutDecision).toContainText("Valeria Prueba");
    await expect(caseWithoutDecision).not.toContainText("Motivo");
    await expect(page.getByTestId("verification-case-reason-case-034-sin-decision")).toHaveCount(0);

    // Caso CON última decisión: muestra "Motivo de la última decisión: <reasonCode> - <comment>"
    const caseWithDecision = page.getByTestId("verification-case-item-case-034-con-decision");
    await expect(caseWithDecision).toBeVisible();
    const reasonEl = page.getByTestId("verification-case-reason-case-034-con-decision");
    await expect(reasonEl).toBeVisible();
    await expect(reasonEl).toHaveText(
      "Motivo de la última decisión: SOAT_BORROSO - Adjuntar fotografía legible del SOAT vigente en Tocancipá",
    );

    // Verificación móvil en 390px y 360px: botones >= 44px y cero desborde horizontal
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 });
      const overflow = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
      }));
      expect(overflow.scrollWidth, `Desborde horizontal a ${String(width)}px`).toBeLessThanOrEqual(
        overflow.clientWidth,
      );

      const loadBtnBox = await page.getByRole("button", { name: "Cargar casos" }).boundingBox();
      expect(loadBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44);

      const selectBtnBox = await caseWithDecision
        .getByRole("button", { name: /Seleccionar|Seleccionado/i })
        .boundingBox();
      expect(selectBtnBox?.height ?? 0).toBeGreaterThanOrEqual(44);
    }
  });
});
