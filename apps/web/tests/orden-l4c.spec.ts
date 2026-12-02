// L4-C: ORDEN 045 (+ resumen 041) en el seguimiento público y ORDEN 049 en el portal del
// domiciliario. Todos los datos son ficticios.
//
// Seguimiento: la página se renderiza en el servidor, así que estas pruebas levantan una API
// simulada en este mismo proceso (puerto L4C_STUB_API_PORT) y el servidor web debe arrancar
// con API_BASE_URL=http://127.0.0.1:<ese puerto>. Sin L4C_STUB_API_PORT se omiten solo las
// pruebas de seguimiento (como el bloque de tokens de web.spec.ts). Si el servidor web
// recibe LEGAL_RESPONSIBLE_NAME / LEGAL_CONTACT_EMAIL / LEGAL_CONTACT_PHONE, pasa los mismos
// valores (ficticios) a Playwright: la prueba exige que aparezcan si están y que no aparezcan
// si faltan.
//
// Capturas opcionales fuera del repositorio: L4C_SHOTS_DIR=/ruta/absoluta
import http from "node:http";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR = process.env["L4C_SHOTS_DIR"];
const STUB_PORT = Number(process.env["L4C_STUB_API_PORT"] ?? "0");
const TOKEN = "trk_l4c_ficticio_0001";

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

async function shot(page: Page, name: string): Promise<void> {
  if (SHOTS_DIR) {
    await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage: true });
  }
}

async function assertTargetsAndNoOverflow(page: Page, scope: string): Promise<void> {
  const metrics = await page.evaluate((sel) => {
    const doc = document.documentElement;
    const targets = [
      ...document.querySelectorAll(`${sel} a, ${sel} button, ${sel} summary`),
    ].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return {
      overflow: doc.scrollWidth > doc.clientWidth,
      count: targets.length,
      small: targets
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => el.textContent.slice(0, 40)),
    };
  }, scope);
  expect(metrics.overflow).toBe(false);
  expect(metrics.count).toBeGreaterThan(0);
  expect(metrics.small).toEqual([]);
}

test.describe("ORDEN 049: cómo se asignan las ofertas (domiciliario)", () => {
  async function mockCourier(page: Page, policy: unknown): Promise<void> {
    await page.route("**/api/proxy/**", async (route) => {
      const url = route.request().url();
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (url.includes("/auth/me")) {
        return json({ id: "u-l4c-1", email: "domi-l4c@example.invalid", status: "ACTIVE" });
      }
      if (url.includes("/couriers/assignment-policy")) {
        return json(policy);
      }
      if (url.includes("/couriers/me")) {
        return json({ id: "c-l4c-1", status: "APPROVED", firstName: "Ficticio", lastName: "Uno" });
      }
      if (url.includes("/offers/available")) {
        return json({ offers: [] });
      }
      if (url.includes("/orders/mine")) {
        return json({ orders: [] });
      }
      return json({});
    });
    await page.addInitScript(() => {
      window.sessionStorage.setItem("domigoo_active_role", "COURIER");
    });
  }

  for (const vp of VIEWPORTS) {
    test(`muestra los criterios con la política publicada a ${String(vp.width)} px`, async ({
      page,
    }) => {
      await page.setViewportSize(vp);
      await mockCourier(page, {
        published: true,
        offerRadiusMeters: 3000,
        directOfferTtlSeconds: 120,
        openOfferTtlSeconds: 90,
        seekingTtlSeconds: 600,
        maxOffersPerWave: 8,
        locationFreshnessSeconds: 120,
      });
      await page.goto("/domiciliario");
      const section = page.getByTestId("courier-assignment-info");
      await expect(section).toBeVisible();
      await expect(
        section.getByRole("heading", { name: "Cómo se asignan las ofertas" }),
      ).toBeVisible();
      await expect(page.getByTestId("courier-assignment-no-policy")).toHaveCount(0);
      await page.getByTestId("courier-assignment-toggle").click();
      await expect(section).toContainText("a máximo 3 km");
      await expect(section).toContainText("máximo de 8 domiciliarios");
      await expect(section).toContainText("El primero que acepta se queda con el pedido");
      await expect(section).toContainText("vence en 1,5 min");
      await expect(section).toContainText("vence en 2 min");
      await expect(section).toContainText("no usa calificaciones");
      await assertTargetsAndNoOverflow(page, '[data-testid="courier-assignment-info"]');
      await section.scrollIntoViewIfNeeded();
      await shot(page, `049-domiciliario-asignacion-${String(vp.width)}`);
    });
  }

  test("sin política publicada lo dice y no muestra cifras", async ({ page }) => {
    await page.setViewportSize(VIEWPORTS[1] ?? { width: 360, height: 780 });
    await mockCourier(page, { published: false });
    await page.goto("/domiciliario");
    await expect(page.getByTestId("courier-assignment-no-policy")).toBeVisible();
    await page.getByTestId("courier-assignment-toggle").click();
    const text = (await page.getByTestId("courier-assignment-info").textContent()) ?? "";
    expect(text).not.toMatch(/\d+(,\d+)? (km|min|s)\b/);
    await shot(page, "049-domiciliario-sin-politica-360");
  });
});

test.describe("ORDEN 045 + 041: avisos en el seguimiento público", () => {
  test.describe.configure({ mode: "serial" });
  test.skip(STUB_PORT === 0, "Requiere L4C_STUB_API_PORT y el servidor web apuntando a esa API");

  let server: http.Server | undefined;
  const state = { privacyPublished: false };

  test.beforeAll(async () => {
    server = http.createServer((req, res) => {
      const url = req.url ?? "";
      const send = (status: number, body: unknown) => {
        res.writeHead(status, { "content-type": "application/json" });
        res.end(JSON.stringify(body));
      };
      if (url === `/v1/tracking/${TOKEN}`) {
        send(200, {
          referenceCode: "L4C00001",
          status: "PICKED_UP",
          restaurantName: "Restaurante Ficticio L4C",
          courierFirstName: "Ficticio",
          deliveryPin: "123456",
          events: [
            {
              fromStatus: null,
              toStatus: "SEEKING_COURIER",
              createdAt: "2026-12-02T05:00:00.000Z",
            },
            {
              fromStatus: "SEEKING_COURIER",
              toStatus: "ACCEPTED",
              createdAt: "2026-12-02T05:02:00.000Z",
            },
          ],
        });
        return;
      }
      if (url === "/v1/legal-documents/current") {
        send(200, {
          documents: state.privacyPublished
            ? [
                {
                  id: "aaaaaaaa-1111-4111-8111-111111111111",
                  kind: "PRIVACY_NOTICE",
                  version: "ficticia-1",
                  contentHash: "0".repeat(64),
                },
              ]
            : [],
        });
        return;
      }
      send(404, { message: "no encontrado" });
    });
    await new Promise<void>((resolve) => {
      server?.listen(STUB_PORT, "127.0.0.1", resolve);
    });
  });

  test.afterAll(async () => {
    await new Promise<void>((resolve) => {
      if (server) {
        server.close(() => {
          resolve();
        });
      } else {
        resolve();
      }
    });
  });

  const name = process.env["LEGAL_RESPONSIBLE_NAME"]?.trim() ?? "";
  const email = process.env["LEGAL_CONTACT_EMAIL"]?.trim() ?? "";

  for (const vp of VIEWPORTS) {
    for (const published of [false, true]) {
      test(`muestra proveedor, SIC y aviso de datos a ${String(vp.width)} px (política ${published ? "publicada" : "sin publicar"})`, async ({
        page,
      }) => {
        state.privacyPublished = published;
        await page.setViewportSize(vp);
        await page.goto(`/tracking/${TOKEN}`);
        await expect(page.getByTestId("tracking-status")).toBeVisible();
        const notices = page.getByTestId("tracking-legal-notices");
        await expect(notices).toBeVisible();
        await expect(page.getByTestId("tracking-provider-intermediary")).toContainText(
          "plataforma tecnológica de intermediación",
        );
        await expect(page.getByTestId("tracking-provider-intermediary")).toContainText(
          "DOMIGOO no cobra ni recibe dinero",
        );
        await expect(page.getByTestId("tracking-restaurant-claims")).toContainText(
          "Restaurante Ficticio L4C",
        );
        await expect(page.getByTestId("tracking-customer-data-notice")).toContainText("WhatsApp");
        await expect(page.getByTestId("tracking-sic-notice")).toContainText(
          "Superintendencia de Industria y Comercio",
        );
        await expect(page.getByTestId("tracking-sic-link")).toHaveAttribute(
          "href",
          "https://www.sic.gov.co",
        );

        if (name !== "") {
          await expect(page.getByTestId("tracking-provider-responsible")).toContainText(name);
        } else {
          await expect(page.getByTestId("tracking-provider-responsible")).toHaveCount(0);
        }
        if (email !== "") {
          await expect(page.getByTestId("tracking-provider-contact")).toContainText(email);
        } else if ((process.env["LEGAL_CONTACT_PHONE"] ?? "").trim() === "") {
          await expect(page.getByTestId("tracking-provider-contact")).toHaveCount(0);
        }

        if (published) {
          await expect(page.getByTestId("tracking-privacy-link")).toHaveAttribute(
            "href",
            "/legal/privacidad",
          );
        } else {
          await expect(page.getByTestId("tracking-privacy-link")).toHaveCount(0);
        }

        // D17a: sin montos en el seguimiento público.
        const text = (await page.locator("main").textContent()) ?? "";
        expect(text).not.toMatch(/COP|\$\s?\d/);
        await assertTargetsAndNoOverflow(page, '[data-testid="tracking-legal-notices"]');
        await shot(
          page,
          `045-seguimiento-${published ? "politica-publicada" : "sin-politica"}-${String(vp.width)}`,
        );
      });
    }
  }
});
