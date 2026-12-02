import { expect, test } from "@playwright/test";

const PORTALS = [
  { path: "/restaurante/pedidos", role: "RESTAURANT", heading: "Portal de Restaurantes" },
  { path: "/domiciliario/entrega", role: "COURIER", heading: "Portal de Domiciliarios" },
  { path: "/cliente/seguir", role: "CUSTOMER", heading: "Panel de Cliente" },
] as const;

const LONG_EMAIL = "persona.con.correo.largo.de.prueba@example.invalid";

test.describe("Encabezado de los portales por rol: título y sesión completos a 390 px y 360 px", () => {
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 360, height: 800 },
  ]) {
    for (const portal of PORTALS) {
      test(`${portal.path} no corta título ni sesión y no desborda a ${String(viewport.width)}px`, async ({
        page,
      }) => {
        await page.setViewportSize(viewport);
        await page.route("**/api/proxy/**", async (route) => {
          const url = route.request().url();
          const json = (body: unknown) =>
            route.fulfill({
              status: 200,
              contentType: "application/json",
              body: JSON.stringify(body),
            });
          if (url.endsWith("/auth/me")) {
            return json({
              id: "usr-header-360",
              email: LONG_EMAIL,
              status: "ACTIVE",
              activeRole: portal.role,
            });
          }
          if (url.endsWith("/restaurants/mine/branches")) {
            return json({ branches: [] });
          }
          if (url.endsWith("/orders/mine")) {
            return json({ role: portal.role, orders: [] });
          }
          return json({});
        });

        await page.goto(portal.path, { waitUntil: "networkidle" });

        const heading = page.locator(".dg-role-topbar-heading");
        await expect(heading).toContainText(portal.heading);
        const pill = page.getByTestId("session-badge");
        await expect(pill).toContainText(LONG_EMAIL);

        const metrics = await page.evaluate(() => {
          const doc = document.documentElement;
          const clipped = [...document.querySelectorAll(".dg-role-topbar *")].filter(
            (el) =>
              el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible",
          );
          const outside = [...document.querySelectorAll(".dg-role-topbar *")].filter((el) => {
            const r = el.getBoundingClientRect();
            return r.width > 0 && (r.right > doc.clientWidth + 0.5 || r.left < -0.5);
          });
          return {
            pageOverflow: doc.scrollWidth > doc.clientWidth,
            clipped: clipped.map((el) => el.className),
            outside: outside.length,
          };
        });
        expect(metrics.pageOverflow).toBe(false);
        expect(metrics.clipped).toEqual([]);
        expect(metrics.outside).toBe(0);

        const logoutBox = await page
          .getByRole("button", { name: "Cerrar sesión" })
          .first()
          .boundingBox();
        expect(logoutBox?.height ?? 0).toBeGreaterThanOrEqual(44);
      });
    }
  }
});
