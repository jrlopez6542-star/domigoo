import { expect, test } from "@playwright/test";

type Rect = {
  top: number;
  bottom: number;
  left: number;
  right: number;
  width: number;
  height: number;
};

function rectsOverlap(a: Rect, b: Rect, tolerance = 0.5): boolean {
  const overlapX = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const overlapY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return overlapX > tolerance && overlapY > tolerance;
}

test.describe("ORDEN 035 (D06a + Hallazgo UI registro) - Copy fiel y sin solape táctil a 390px y 360px", () => {
  test("el selector de rol muestra el texto fiel al modelo de WhatsApp en /acceso", async ({
    page,
  }) => {
    await page.goto("/acceso");
    const clienteCard = page.getByTestId("select-role-cliente");
    await expect(clienteCard).toBeVisible();
    await expect(clienteCard).toContainText(
      "Pide por WhatsApp a tu restaurante, sigue tu domicilio en vivo y consulta la tarifa estimada.",
    );
    await expect(clienteCard).not.toContainText("prepara tus próximas órdenes");
  });

  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 780 },
  ]) {
    test(`registro en /cliente y /domiciliario a ${String(viewport.width)}px: enlaces y casillas >= 44px, cero solape táctil y sin desborde`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.route("**/api/proxy/**", async (route) => {
        const url = route.request().url();
        if (url.includes("/auth/me")) {
          await route.fulfill({ status: 401, contentType: "application/json", body: "{}" });
          return;
        }
        if (url.includes("/legal-documents/current")) {
          await route.fulfill({
            status: 200,
            contentType: "application/json",
            body: JSON.stringify({
              documents: [
                {
                  id: "11111111-1111-4111-8111-111111111111",
                  kind: "TERMS",
                  version: "2026-02",
                  contentHash: "a".repeat(64),
                },
                {
                  id: "22222222-2222-4222-8222-222222222222",
                  kind: "PRIVACY_NOTICE",
                  version: "2026-02",
                  contentHash: "b".repeat(64),
                },
                {
                  id: "33333333-3333-4333-8333-333333333333",
                  kind: "DOCUMENT_PROCESSING",
                  version: "2026-02",
                  contentHash: "c".repeat(64),
                },
              ],
            }),
          });
          return;
        }
        await route.fulfill({ status: 200, contentType: "application/json", body: "{}" });
      });

      for (const route of ["/cliente?modo=registro", "/domiciliario?modo=registro"]) {
        await page.goto(route, { waitUntil: "networkidle" });
        await expect(page.getByTestId("register-consents")).toBeVisible();

        const metrics = await page.evaluate(() => {
          const group = document.querySelector('[data-testid="register-consents"]');
          const rows = Array.from(group?.querySelectorAll("label.dg-check-row") ?? []).map(
            (row, rowIndex) => {
              const r = row.getBoundingClientRect();
              const links = Array.from(row.querySelectorAll("a.dg-inline-link")).map((a) => {
                const ar = a.getBoundingClientRect();
                return {
                  text: a.textContent.trim(),
                  rowIndex,
                  rect: {
                    top: ar.top,
                    bottom: ar.bottom,
                    left: ar.left,
                    right: ar.right,
                    width: ar.width,
                    height: ar.height,
                  },
                };
              });
              return {
                rowIndex,
                rect: {
                  top: r.top,
                  bottom: r.bottom,
                  left: r.left,
                  right: r.right,
                  width: r.width,
                  height: r.height,
                },
                links,
              };
            },
          );
          return {
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            rows,
          };
        });

        expect(
          metrics.scrollWidth,
          `Desborde horizontal en ${route} a ${String(viewport.width)}px`,
        ).toBeLessThanOrEqual(metrics.clientWidth);

        expect(metrics.rows.length).toBeGreaterThanOrEqual(3);

        // 1. Cada fila de casilla mide >= 44px y no se solapa con la siguiente
        for (let i = 0; i < metrics.rows.length; i += 1) {
          const row = metrics.rows[i];
          expect(row).toBeDefined();
          if (!row) continue;
          expect(row.rect.height).toBeGreaterThanOrEqual(44);
          const nextRow = metrics.rows[i + 1];
          if (nextRow) {
            expect(
              row.rect.bottom,
              `Solape entre fila ${String(i)} y fila ${String(i + 1)} en ${route}`,
            ).toBeLessThanOrEqual(nextRow.rect.top + 0.5);
          }
        }

        // 2. Cada enlace .dg-inline-link mide >= 44x44, permanece dentro de su propia fila
        //    y NO se solapa con ninguna otra fila ni con ningún otro enlace
        const allLinks = metrics.rows.flatMap((r) => r.links);
        expect(allLinks.length).toBeGreaterThanOrEqual(3);

        for (const link of allLinks) {
          expect(link.rect.height, `Altura < 44px en "${link.text}"`).toBeGreaterThanOrEqual(44);
          expect(link.rect.width, `Ancho < 44px en "${link.text}"`).toBeGreaterThanOrEqual(44);

          const ownRow = metrics.rows[link.rowIndex];
          expect(ownRow).toBeDefined();
          if (!ownRow) continue;
          expect(
            link.rect.top,
            `Enlace "${link.text}" sobresale por arriba de su fila en ${route} (${String(viewport.width)}px)`,
          ).toBeGreaterThanOrEqual(ownRow.rect.top - 0.5);
          expect(
            link.rect.bottom,
            `Enlace "${link.text}" sobresale por abajo de su fila en ${route} (${String(viewport.width)}px)`,
          ).toBeLessThanOrEqual(ownRow.rect.bottom + 0.5);

          for (const otherRow of metrics.rows) {
            if (otherRow.rowIndex === link.rowIndex) continue;
            expect(
              rectsOverlap(link.rect, otherRow.rect),
              `Enlace "${link.text}" se solapa con fila ${String(otherRow.rowIndex)} en ${route} (${String(viewport.width)}px)`,
            ).toBe(false);
          }
        }

        for (let i = 0; i < allLinks.length; i += 1) {
          const linkA = allLinks[i];
          if (!linkA) continue;
          for (let j = i + 1; j < allLinks.length; j += 1) {
            const linkB = allLinks[j];
            if (!linkB) continue;
            expect(
              rectsOverlap(linkA.rect, linkB.rect),
              `Solape entre enlaces "${linkA.text}" y "${linkB.text}" en ${route} (${String(viewport.width)}px)`,
            ).toBe(false);
          }
        }
      }
    });
  }
});
