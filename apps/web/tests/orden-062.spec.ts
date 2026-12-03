import { mkdirSync } from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

const SHOTS_DIR =
  process.env["ORDEN_062_SHOTS_DIR"] ?? path.join(process.cwd(), "test-results", "orden-062");

const VIEWPORTS = [
  { width: 390, height: 844 },
  { width: 360, height: 780 },
];

// JPEG mínimo sintético válido (1x1)
const TINY_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xdb, 0x00, 0x43, 0x00, 0x03, 0x02, 0x02, 0x03, 0x02, 0x02, 0x03,
  0x03, 0x03, 0x03, 0x04, 0x03, 0x03, 0x04, 0x05, 0x08, 0x05, 0x05, 0x04, 0x04, 0x05, 0x0a, 0x07,
  0x07, 0x06, 0x08, 0x0c, 0x0a, 0x0c, 0x0c, 0x0b, 0x0a, 0x0b, 0x0b, 0x0d, 0x0e, 0x12, 0x10, 0x0d,
  0x0e, 0x11, 0x0e, 0x0b, 0x0b, 0x10, 0x16, 0x10, 0x11, 0x13, 0x14, 0x15, 0x15, 0x15, 0x0c, 0x0f,
  0x17, 0x18, 0x16, 0x14, 0x18, 0x12, 0x14, 0x15, 0x14, 0xff, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x01,
  0x00, 0x01, 0x01, 0x01, 0x11, 0x00, 0xff, 0xc4, 0x00, 0x14, 0x00, 0x01, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x09, 0xff, 0xc4, 0x00, 0x14,
  0x10, 0x01, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00,
  0x00, 0x00, 0xff, 0xda, 0x00, 0x08, 0x01, 0x01, 0x00, 0x00, 0x3f, 0x00, 0x37, 0xff, 0xd9,
]);

async function saveShot(page: Page, filename: string): Promise<void> {
  mkdirSync(SHOTS_DIR, { recursive: true });
  await page.screenshot({
    path: path.join(SHOTS_DIR, filename),
    fullPage: true,
  });
}

async function assertNoHorizontalOverflow(page: Page, maxWidth: number): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(maxWidth);
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);
}

async function assertMinTouchTarget(page: Page, testId: string): Promise<void> {
  const box = await page.getByTestId(testId).boundingBox();
  expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
}

test.describe("ORDEN 062 — Domiciliario web: vehículo, documentos y verificación", () => {
  for (const viewport of VIEWPORTS) {
    test(`a ${String(viewport.width)}px: moto vs bicicleta, consentimiento faltante, subida fallida y exitosa, vista previa blob y envío NEEDS_CHANGES -> PENDING_HUMAN`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.addInitScript(() => {
        window.localStorage.setItem("domigoo.activeRole", "COURIER");
      });

      let courierStatus = "REGISTERING";
      let docConsentActive = false;
      let verificationCallCount = 0;
      let failNextUploadWithApiError = true;
      const savedVehicles: unknown[] = [];
      let docCounter = 0;

      await page.route("**/api/proxy/**", async (route) => {
        const reqUrl = new URL(route.request().url());
        const method = route.request().method();
        const pathname = reqUrl.pathname;
        const json = (body: unknown, status = 200) =>
          route.fulfill({
            status,
            contentType: "application/json",
            body: JSON.stringify(body),
          });

        if (pathname.endsWith("/auth/me") && method === "GET") {
          return json({
            id: "u-courier-062",
            email: "domiciliario-062@example.invalid",
            phoneE164: "+573001110062",
            status: "ACTIVE",
            mustChangePassword: false,
          });
        }
        if (pathname.endsWith("/couriers/me") && method === "GET") {
          return json({
            id: "cour-062",
            status: courierStatus,
            firstName: "Sofía",
            lastName: "Prueba",
          });
        }
        if (pathname.endsWith("/consents/current") && method === "GET") {
          const purpose = reqUrl.searchParams.get("purpose");
          if (purpose === "DOCUMENT_STORAGE") {
            return json({ active: docConsentActive });
          }
          return json({ active: true });
        }
        if (pathname.endsWith("/legal-documents/current") && method === "GET") {
          return json({
            documents: [
              {
                id: "11111111-1111-4111-8111-111111111111",
                kind: "DOCUMENT_PROCESSING",
                version: "2026-12",
                contentHash: "hash-062",
              },
            ],
          });
        }
        if (pathname.endsWith("/consents") && method === "POST") {
          docConsentActive = true;
          return json(
            { id: "consent-doc-062", legalDocumentId: "11111111-1111-4111-8111-111111111111" },
            201,
          );
        }
        if (pathname.endsWith("/couriers/me/vehicle") && method === "POST") {
          const body = route.request().postDataJSON() as { type?: string; plate?: string };
          savedVehicles.push(body);
          return json(
            {
              id: "veh-062",
              type: body.type ?? "MOTORCYCLE",
              plate: body.type === "MOTORCYCLE" ? (body.plate ?? "ABC12D") : null,
              status: "ACTIVE",
            },
            201,
          );
        }
        if (pathname.endsWith("/couriers/me/documents") && method === "POST") {
          if (failNextUploadWithApiError) {
            failNextUploadWithApiError = false;
            return json({ message: "Tipo de archivo no permitido" }, 422);
          }
          docCounter += 1;
          return json(
            {
              id: `doc-062-${String(docCounter)}`,
              sha256: "a".repeat(64),
              mimeType: "image/jpeg",
              byteSize: TINY_JPEG.length,
              type: "UPLOADED",
              status: "UPLOADED",
            },
            201,
          );
        }
        if (pathname.includes("/couriers/me/documents/") && method === "GET") {
          return route.fulfill({
            status: 200,
            contentType: "image/jpeg",
            headers: { "x-content-type-options": "nosniff", "cache-control": "private, no-store" },
            body: TINY_JPEG,
          });
        }
        if (pathname.endsWith("/couriers/me/verification-cases") && method === "POST") {
          verificationCallCount += 1;
          if (verificationCallCount === 1) {
            courierStatus = "NEEDS_CHANGES";
            return json({ id: "case-062-1", status: "NEEDS_CHANGES" }, 201);
          }
          courierStatus = "PENDING_VERIFICATION";
          return json({ id: "case-062-2", status: "PENDING_HUMAN" }, 201);
        }
        if (pathname.endsWith("/offers/available")) {
          return json({ offers: [] });
        }
        if (pathname.endsWith("/orders/mine")) {
          return json({ role: "COURIER", orders: [] });
        }
        if (pathname.endsWith("/couriers/assignment-policy")) {
          return json({ published: false });
        }
        return json({});
      });

      // 1) Inicio: estado general En registro y aviso de no aprobado
      await page.goto("/domiciliario", { waitUntil: "networkidle" });
      await expect(page.getByTestId("courier-general-status")).toContainText("En registro");
      await expect(page.getByTestId("courier-not-approved-notice")).toContainText(
        "Aún no estás aprobado para recibir ofertas.",
      );
      await assertMinTouchTarget(page, "courier-complete-onboarding-link");
      await assertNoHorizontalOverflow(page, viewport.width);

      // 2) Ir a /domiciliario/perfil: Moto muestra campos de placa/SOAT/técnico y 6 documentos
      await page.getByTestId("courier-complete-onboarding-link").click();
      await expect(page).toHaveURL(/\/domiciliario\/perfil$/);
      await expect(page.getByTestId("courier-motorcycle-fields")).toBeVisible();
      await expect(page.getByTestId("courier-doc-row-SOAT")).toBeVisible();
      await expect(page.getByTestId("courier-doc-row-TECH_INSPECTION")).toBeVisible();
      await expect(page.getByTestId("courier-doc-row-DRIVER_LICENSE")).toBeVisible();
      await expect(page.getByTestId("courier-documents-progress")).toHaveText("0 de 6 subidos");

      // Captura de moto + consentimiento faltante
      await expect(page.getByTestId("courier-doc-consent-card")).toBeVisible();
      await assertMinTouchTarget(page, "courier-save-vehicle-btn");
      await assertMinTouchTarget(page, "courier-doc-consent-accept-btn");
      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-062-perfil-moto-${String(viewport.width)}px.png`);

      // 3) Cambiar a Bicicleta -> desaparecen campos de moto y quedan solo 3 documentos
      await page.getByTestId("courier-vehicle-option-BICYCLE").click();
      await expect(page.getByTestId("courier-motorcycle-fields")).toBeHidden();
      await expect(page.getByTestId("courier-doc-row-SOAT")).toBeHidden();
      await expect(page.getByTestId("courier-doc-row-NATIONAL_ID")).toBeVisible();
      await expect(page.getByTestId("courier-doc-row-PROFILE_PHOTO")).toBeVisible();
      await expect(page.getByTestId("courier-doc-row-VEHICLE_PHOTO")).toBeVisible();
      await expect(page.getByTestId("courier-documents-progress")).toHaveText("0 de 3 subidos");

      await page.getByTestId("courier-save-vehicle-btn").click();
      await expect(page.getByTestId("courier-vehicle-success")).toContainText("Bicicleta");
      expect(savedVehicles[0]).toEqual({ type: "BICYCLE" });

      // 4) Aceptar consentimiento DOCUMENT_STORAGE faltante
      await page.getByTestId("courier-doc-consent-checkbox").check();
      await page.getByTestId("courier-doc-consent-accept-btn").click();
      await expect(page.getByTestId("courier-doc-consent-card")).toBeHidden();

      // 5) Subida fallida: primero error de API 422 «Tipo de archivo no permitido»
      await page.getByTestId("courier-doc-input-NATIONAL_ID").setInputFiles({
        name: "cedula.jpg",
        mimeType: "image/jpeg",
        buffer: TINY_JPEG,
      });
      await expect(page.getByTestId("courier-doc-error-NATIONAL_ID")).toHaveText(
        "Tipo de archivo no permitido",
      );

      // Validación cliente de archivo no permitido sin golpear red
      await page.getByTestId("courier-doc-input-PROFILE_PHOTO").setInputFiles({
        name: "archivo.exe",
        mimeType: "application/x-msdownload",
        buffer: Buffer.from("MZ"),
      });
      await expect(page.getByTestId("courier-doc-error-PROFILE_PHOTO")).toHaveText(
        "Tipo de archivo no permitido",
      );

      // 6) Subida exitosa de los 3 documentos de bicicleta
      const submitBtn = page.getByTestId("courier-submit-verification-btn");
      await expect(submitBtn).toBeDisabled();

      for (const docType of ["NATIONAL_ID", "PROFILE_PHOTO", "VEHICLE_PHOTO"] as const) {
        await page.getByTestId(`courier-doc-input-${docType}`).setInputFiles({
          name: `${docType.toLowerCase()}.jpg`,
          mimeType: "image/jpeg",
          buffer: TINY_JPEG,
        });
        await expect(page.getByTestId(`courier-doc-status-${docType}`)).toHaveText("Subido");
        await assertMinTouchTarget(page, `courier-doc-upload-btn-${docType}`);
      }

      await expect(page.getByTestId("courier-documents-progress")).toHaveText("3 de 3 subidos");
      await expect(submitBtn).toBeEnabled();
      await assertMinTouchTarget(page, "courier-submit-verification-btn");

      // 7) Vista previa privada vía GET couriers/me/documents/:id como blob
      await page.getByTestId("courier-doc-preview-btn-VEHICLE_PHOTO").click();
      await expect(page.getByTestId("courier-doc-preview-modal")).toBeVisible();
      const imgSrc = await page.getByTestId("courier-doc-preview-image").getAttribute("src");
      expect(imgSrc?.startsWith("blob:")).toBe(true);
      await page.getByTestId("courier-doc-preview-close").click();
      await expect(page.getByTestId("courier-doc-preview-modal")).toBeHidden();

      // 8) Enviar a verificación -> primero NEEDS_CHANGES
      await submitBtn.click();
      await expect(page.getByTestId("courier-verification-needs-changes")).toBeVisible();
      await expect(page.getByTestId("courier-profile-status")).toContainText("Requiere cambios");

      // 9) Reenviar -> PENDING_HUMAN con mensaje exacto
      await submitBtn.click();
      await expect(page.getByTestId("courier-verification-pending")).toHaveText(
        "Recibimos tu solicitud. Un revisor de DOMIGOO la revisará.",
      );
      await expect(page.getByTestId("courier-profile-status")).toContainText("En revisión");
      await assertNoHorizontalOverflow(page, viewport.width);
      await saveShot(page, `orden-062-bici-enviado-${String(viewport.width)}px.png`);

      // 10) En Ubicación sin aprobar: botón Disponible deshabilitado + aviso exacto
      await page.getByTestId("nav-domiciliario-ubicacion-bottom").click();
      await expect(page).toHaveURL(/\/domiciliario\/ubicacion$/);
      await expect(page.getByTestId("courier-ubicacion-not-approved-notice")).toHaveText(
        "Aún no estás aprobado para recibir ofertas.",
      );
      await expect(page.getByTestId("courier-go-available-btn")).toBeDisabled();
    });
  }

  test("si el domiciliario ya está APPROVED, muestra el mensaje bloqueado en lugar del selector de vehículo", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.addInitScript(() => {
      window.localStorage.setItem("domigoo.activeRole", "COURIER");
    });
    await page.route("**/api/proxy/**", async (route) => {
      const reqUrl = new URL(route.request().url());
      const pathname = reqUrl.pathname;
      const json = (body: unknown, status = 200) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (pathname.endsWith("/auth/me")) {
        return json({
          id: "u-approved",
          email: "aprobado@example.invalid",
          status: "ACTIVE",
          mustChangePassword: false,
        });
      }
      if (pathname.endsWith("/couriers/me")) {
        return json({
          id: "cour-app",
          status: "APPROVED",
          firstName: "Carlos",
          lastName: "Prueba",
        });
      }
      if (pathname.endsWith("/consents/current")) {
        return json({ active: true });
      }
      return json({ offers: [], orders: [] });
    });

    await page.goto("/domiciliario/perfil", { waitUntil: "networkidle" });
    await expect(page.getByTestId("courier-vehicle-locked-notice")).toContainText(
      "Para cambiar de vehículo contacta a DOMIGOO",
    );
    await expect(page.getByTestId("courier-vehicle-form")).toHaveCount(0);
  });
});
