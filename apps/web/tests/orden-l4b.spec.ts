import { syntheticLegalDocByRequest } from "./fixtures/current-legal";
import { CONTACT_NOTICE_MOCK, RESTAURANT_TERMS_MOCK } from "./contact-fixture";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

// Capturas opcionales fuera del repositorio: L4B_SHOTS_DIR=/ruta/absoluta
const SHOTS_DIR = process.env["L4B_SHOTS_DIR"];

const BRANCH_ID = "11111111-1111-4111-8111-111111111111";
const RESTAURANT_ID = "22222222-2222-4222-8222-222222222222";
const ORDER_ID = "33333333-3333-4333-8333-333333333333";

type Captured = { url: string; method: string; body: unknown };

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

async function shot(page: Page, name: string, fullPage = true): Promise<void> {
  if (SHOTS_DIR) {
    await page.screenshot({ path: path.join(SHOTS_DIR, `${name}.png`), fullPage });
  }
}

async function assertMobileBasics(page: Page, scope: string): Promise<void> {
  const metrics = await page.evaluate((sel) => {
    const doc = document.documentElement;
    const targets = [
      ...document.querySelectorAll(
        `${sel} button, ${sel} input:not([type=checkbox]), ${sel} select, ${sel} label.dg-check-row--touch`,
      ),
    ].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    });
    return {
      pageOverflow: doc.scrollWidth > doc.clientWidth,
      small: targets
        .filter((el) => el.getBoundingClientRect().height < 43.5)
        .map((el) => el.id || el.textContent.slice(0, 40)),
    };
  }, scope);
  expect(metrics.pageOverflow).toBe(false);
  expect(metrics.small).toEqual([]);
}

async function mockRegistrationApi(page: Page, registered: Captured[]): Promise<void> {
  await page.route("**/api/proxy/**", async (route) => {
    const request = route.request();
    const url = request.url();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.endsWith("/legal-documents/current/ORDER_CONTACT_NOTICE"))
      return json(CONTACT_NOTICE_MOCK);
    if (url.endsWith("/legal-documents/current/TERMS_RESTAURANT"))
      return json(RESTAURANT_TERMS_MOCK);
    if (url.endsWith("/auth/me")) {
      return json({}, 401);
    }
    if (url.includes("/legal-documents/current/")) {
      return json(syntheticLegalDocByRequest(url));
    }
    if (url.endsWith("/auth/register")) {
      registered.push({ url, method: request.method(), body: request.postDataJSON() });
      return json({ message: "Registro simulado no disponible en la prueba" }, 503);
    }
    return json({});
  });
}

async function mockRestaurantApi(
  page: Page,
  captured: Captured[],
  branch: { publicPhone: string | null; publicPhoneAuthorized: boolean },
): Promise<void> {
  await page.route("**/api/proxy/**", async (route) => {
    const request = route.request();
    const url = request.url();
    const json = (body: unknown, status = 200) =>
      route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
    if (url.endsWith("/legal-documents/current/ORDER_CONTACT_NOTICE"))
      return json(CONTACT_NOTICE_MOCK);
    if (url.endsWith("/legal-documents/current/TERMS_RESTAURANT"))
      return json(RESTAURANT_TERMS_MOCK);
    if (url.endsWith("/auth/me")) {
      return json({
        id: "usr-l4b",
        email: "restaurante-l4b@example.invalid",
        status: "ACTIVE",
        activeRole: "RESTAURANT",
      });
    }
    if (url.endsWith("/branches/mine")) {
      return json({
        branches: [
          {
            id: BRANCH_ID,
            restaurantId: RESTAURANT_ID,
            restaurantName: "Restaurante ficticio L4-B",
            establishmentName: "Local",
            name: "Principal",
            addressLine: "Calle sintética 1",
            status: "ACTIVE",
            restaurantStatus: "ACTIVE",
            membershipRole: "OWNER",
            publicPhone: branch.publicPhone,
            publicPhoneAuthorized: branch.publicPhoneAuthorized,
          },
        ],
      });
    }
    if (url.endsWith("/orders/mine")) {
      return json({ role: "RESTAURANT", orders: [] });
    }
    if (url.endsWith("/site"))
      return json({ branchId: BRANCH_ID, longitude: -73.9125, latitude: 4.9652 });
    if (url.endsWith("/tariffs/quote")) {
      return json({ deliveryFeeCop: 6000, distanceMeters: 1800 });
    }
    if (url.endsWith("/api/proxy/orders") && request.method() === "POST") {
      return json({ id: ORDER_ID, status: "DRAFT" }, 201);
    }
    if (url.endsWith(`/orders/${ORDER_ID}/publish`)) {
      captured.push({ url, method: request.method(), body: request.postDataJSON() });
      return json({ status: "SEEKING_COURIER" });
    }
    if (url.endsWith("/public-phone")) {
      const body = request.postDataJSON() as { publicPhone: string; publicationConsent?: true };
      captured.push({ url, method: request.method(), body });
      const cleared = body.publicPhone === "";
      branch.publicPhone = cleared ? null : body.publicPhone.replace(/\s+/g, "");
      branch.publicPhoneAuthorized = !cleared && body.publicationConsent === true;
      return json({
        publicPhone: branch.publicPhone,
        publicationAuthorized: branch.publicPhoneAuthorized,
      });
    }
    return json({});
  });
}

test.describe("L4-B — consentimientos separados (044), declaración por pedido (041) y WhatsApp público (042)", () => {
  for (const viewport of VIEWPORTS) {
    const w = String(viewport.width);

    test(`044 registro a ${w}px: casilla propia de transmisión internacional, sin marcar y obligatoria`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const registered: Captured[] = [];
      await mockRegistrationApi(page, registered);
      await page.goto("/cliente?modo=registro", { waitUntil: "networkidle" });

      const intl = page.getByTestId("consent-international-transmission");
      await expect(intl).toBeVisible();
      await expect(intl).not.toBeChecked();
      await expect(page.getByTestId("register-consents")).toContainText("documento vigente");
      await expect(page.locator('input[name="marketingAccepted"]')).toHaveCount(0);
      await expect(page.getByTestId("register-consents")).not.toContainText(
        /comunicaciones comerciales/i,
      );
      await assertMobileBasics(page, ".dg-auth-form");
      // Capturas de la pantalla visible (la fila de acciones fija al pie no se ve bien en página completa).
      await shot(page, `044-registro-${w}`, false);
      await intl.scrollIntoViewIfNeeded();
      await shot(page, `044-registro-casillas-${w}`, false);

      await page.locator("#auth-identifier").fill("persona-l4b@example.invalid");
      await page.locator("#auth-password").fill("ClaveDePrueba2026");
      await page.locator('input[name="termsAccepted"]').check();
      await page.locator('input[name="privacyAccepted"]').check();
      await page.getByRole("button", { name: "Registrarme" }).click();
      await expect(
        page.getByRole("alert").filter({ hasText: "transmisión internacional" }),
      ).toBeVisible();
      expect(registered).toHaveLength(0);
      await shot(page, `044-registro-sin-transmision-${w}`, false);

      await intl.check();
      await page.getByRole("button", { name: "Registrarme" }).click();
      await expect.poll(() => registered.length).toBe(1);
      const consents = (registered[0]?.body as { consents: Record<string, unknown> }).consents;
      expect(consents["termsAccepted"]).toBe(true);
      expect(consents["privacyAccepted"]).toBe(true);
      expect(consents["internationalTransmissionAccepted"]).toBe(true);
      expect(consents["marketingAccepted"]).toBe(false);
    });

    test(`041 publicar a ${w}px: exige el aviso exacto y la declaración afirmativa`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const captured: Captured[] = [];
      await mockRestaurantApi(page, captured, { publicPhone: null, publicPhoneAuthorized: false });
      await page.goto("/restaurante/nuevo-domicilio", { waitUntil: "networkidle" });

      await page.getByLabel("Pega las coordenadas de Google Maps").fill("4.9701, -73.9180");
      await page.getByRole("button", { name: "Ubicar coordenadas" }).click();
      await page.getByRole("button", { name: "Confirmar ubicación" }).click();
      await expect(page.locator(".dg-pill", { hasText: "Tarifa mínima publicada" })).toBeVisible();
      await page.getByTestId("wizard-step-2").click();
      await page.getByRole("button", { name: "Crear borrador" }).click();
      await expect(page.getByText("Borrador creado.")).toBeVisible();
      await page.getByTestId("wizard-step-3").click();
      await expect(page.getByTestId("wizard-panel-3")).toBeVisible();

      await page.locator("#rest-customer-name").fill("Cliente Ficticio");
      await page.locator("#rest-customer-phone").fill("+573000000001");
      await page.locator("#rest-dropoff-address").fill("Calle sintética 2");
      const declaration = page.getByTestId("customer-data-declaration-checkbox");
      await expect(declaration).not.toBeChecked();
      await expect(page.getByTestId("customer-data-declaration")).toContainText(
        CONTACT_NOTICE_MOCK.content,
      );
      await assertMobileBasics(page, "[data-testid='wizard-panel-3'] form");
      await page.getByTestId("customer-data-declaration").scrollIntoViewIfNeeded();
      await shot(page, `041-publicar-${w}`);

      await expect(page.getByRole("button", { name: "Publicar domicilio" })).toBeDisabled();
      expect(captured).toHaveLength(0);
      await shot(page, `041-publicar-sin-declaracion-${w}`);

      await declaration.check();
      await page.locator("#rest-customer-name").fill("Otro destinatario");
      await expect(declaration).not.toBeChecked();
      await page.locator("#rest-customer-name").fill("Cliente Ficticio");
      await declaration.check();
      await page.getByText("Acepto esta versión de los términos para restaurantes.").click();
      await page.getByRole("button", { name: "Publicar domicilio" }).click();
      await expect.poll(() => captured.length).toBe(1);
      const body = captured[0]?.body as Record<string, unknown>;
      expect(body["customerDataDeclaration"]).toBe(true);
      expect(body["customerName"]).toBe("Cliente Ficticio");
      expect(body["customerContactNotice"]).toEqual({
        id: CONTACT_NOTICE_MOCK.id,
        version: CONTACT_NOTICE_MOCK.version,
        contentHash: CONTACT_NOTICE_MOCK.contentHash,
      });
      expect(body["restaurantTermsDocumentId"]).toBe(RESTAURANT_TERMS_MOCK.id);
      expect(body["restaurantTermsAccepted"]).toBe(true);
      // ORDEN 059: tras publicar lleva a Pedidos; al volver a Nuevo domicilio la casilla sigue sin marcar.
      await expect(page).toHaveURL(/\/restaurante\/pedidos$/);
      await page
        .getByRole("navigation", { name: "Barra inferior de Restaurante" })
        .getByRole("link", { name: "Nuevo" })
        .click();
      await expect(page).toHaveURL(/\/restaurante\/nuevo-domicilio$/);
      await page.getByTestId("wizard-step-3").click();
      await expect(page.getByTestId("customer-data-declaration-checkbox")).not.toBeChecked();
    });

    test(`042 WhatsApp público a ${w}px: número heredado oculto hasta autorizar, autorización expresa y retiro`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      const captured: Captured[] = [];
      const branch = { publicPhone: "+573001112233", publicPhoneAuthorized: false };
      await mockRestaurantApi(page, captured, branch);
      await page.goto("/restaurante/negocio", { waitUntil: "networkidle" });

      const section = page.getByTestId("branch-public-phone-section");
      await expect(section).toBeVisible();
      await expect(section.getByTestId("branch-public-phone-unauthorized")).toBeVisible();
      const consent = page.getByTestId("branch-public-phone-consent-checkbox");
      await expect(consent).not.toBeChecked();
      await section.scrollIntoViewIfNeeded();
      await assertMobileBasics(page, "[data-testid='branch-public-phone-section']");
      await shot(page, `042-heredado-sin-autorizacion-${w}`);

      // Autoriza de forma expresa el mismo número -> PATCH con publicationConsent: true
      await consent.check();
      await page.getByTestId("save-public-phone-btn").click();
      await expect.poll(() => captured.length).toBe(1);
      expect(captured[0]?.body).toEqual({
        publicPhone: "+573001112233",
        publicationConsent: true,
      });
      await expect(page.getByTestId("branch-public-phone-success")).toBeVisible();
      await expect(section.getByTestId("branch-public-phone-unauthorized")).toHaveCount(0);
      await expect(consent).toBeChecked();
      await shot(page, `042-autorizado-${w}`);

      // Cambiar el número exige volver a marcar la casilla.
      await page.locator("#branch-public-phone-input").fill("+573004445566");
      await expect(consent).not.toBeChecked();

      // Desmarcar y guardar deja de publicar: se quita el número (la API revoca la autorización).
      await page.getByTestId("save-public-phone-btn").click();
      await expect.poll(() => captured.length).toBe(2);
      expect(captured[1]?.body).toEqual({ publicPhone: "" });
      await expect(page.getByTestId("branch-public-phone-success")).toContainText(
        "Retiraste la autorización",
      );
      await shot(page, `042-retirado-${w}`);

      // Sin número publicado, guardar sin la casilla muestra el error y no llama a la API.
      await page.locator("#branch-public-phone-input").fill("+573004445566");
      await page.getByTestId("save-public-phone-btn").click();
      await expect(page.getByTestId("branch-public-phone-error")).toContainText(
        "marca la autorización de publicación",
      );
      expect(captured).toHaveLength(2);
    });
  }
});
