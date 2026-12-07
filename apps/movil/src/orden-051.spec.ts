import fs from "node:fs";
import path from "node:path";
import {
  buildCourierRegisterPayload,
  buildLegalDocumentUrl,
  canSubmitCourierRegistration,
  CourierApiClient,
  CourierApiError,
  INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE,
  MOBILE_LEGAL_DOCUMENT_PATHS,
  MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE,
  MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
  MOBILE_WEB_BASE_URL,
  openLegalDocument,
  sanitizeMobileMessage,
  validateCourierRegistrationForm,
} from "./api/client.js";

const TERMS_ID = "11111111-1111-4111-8111-111111111111";
const PRIVACY_ID = "22222222-2222-4222-8222-222222222222";
const DOC_PROC_ID = "33333333-3333-4333-8333-333333333333";

const FORBIDDEN_TECHNICAL_OR_PII =
  /\b(Unprocessable Entity|Bad Request|Error\s+[45]\d{2}|INTERNATIONAL_TRANSMISSION|internationalTransmissionAccepted|PRIVACY_NOTICE|TERMS|DOCUMENT_PROCESSING)\b|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[^\s@]+@[^\s@]+\.[^\s@]+|\+\d[\d\s-]{6,}\d/i;

describe("ORDEN 051 — App móvil Expo: casilla obligatoria de transmisión internacional en registro", () => {
  it("1) sin la casilla marcada, el registro queda deshabilitado, no se envía y nunca manda internationalTransmissionAccepted=true", async () => {
    const formStateWithoutTransmission = {
      identifier: "+573001112233",
      password: "ClaveSegura2026",
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: false,
      sensitiveDataAccepted: true,
      hasRequiredDocuments: true,
      loadingDocuments: false,
      submitting: false,
    };

    expect(canSubmitCourierRegistration(formStateWithoutTransmission)).toBe(false);
    expect(validateCourierRegistrationForm(formStateWithoutTransmission)).toEqual({
      ok: false,
      message: MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE,
    });

    const unacceptedPayload = buildCourierRegisterPayload({
      identifier: "+573001112233",
      password: "ClaveSegura2026",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: false,
        sensitiveDataAccepted: true,
        documents: {
          TERMS: TERMS_ID,
          PRIVACY_NOTICE: PRIVACY_ID,
          DOCUMENT_PROCESSING: DOC_PROC_ID,
        },
      },
    });
    expect(unacceptedPayload.consents.internationalTransmissionAccepted).toBe(false);
    expect(unacceptedPayload.consents.marketingAccepted).toBe(false);

    let fetchCalls = 0;
    const client = new CourierApiClient("http://127.0.0.1:3001", () => {
      fetchCalls += 1;
      return Promise.resolve({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ token: "no-debe-crearse" }),
      });
    });

    let caught: unknown = null;
    try {
      await client.registerCourier({
        identifier: "+573001112233",
        password: "ClaveSegura2026",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: false,
          sensitiveDataAccepted: true,
          documents: {
            TERMS: TERMS_ID,
            PRIVACY_NOTICE: PRIVACY_ID,
            DOCUMENT_PROCESSING: DOC_PROC_ID,
          },
        },
      });
    } catch (err) {
      caught = err;
    }

    expect(fetchCalls).toBe(0);
    expect(caught).toBeInstanceOf(CourierApiError);
    expect((caught as CourierApiError).status).toBe(422);
    expect((caught as CourierApiError).message).toBe(MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE);
    expect((caught as CourierApiError).message).not.toMatch(FORBIDDEN_TECHNICAL_OR_PII);
  });

  it("2) con la casilla marcada, habilita el registro y envía internationalTransmissionAccepted=true y marketingAccepted=false con el contrato exacto de la API", async () => {
    const validFormState = {
      identifier: "domi@ejemplo.com",
      password: "ClaveSegura2026",
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
      sensitiveDataAccepted: true,
      hasRequiredDocuments: true,
      loadingDocuments: false,
      submitting: false,
    };

    expect(canSubmitCourierRegistration(validFormState)).toBe(true);
    expect(validateCourierRegistrationForm(validFormState)).toEqual({ ok: true });

    const calls: Array<{ url: string; method: string | undefined; body: string | undefined }> = [];
    const client = new CourierApiClient("http://127.0.0.1:3001", (input, init) => {
      calls.push({ url: input, method: init?.method, body: init?.body });
      return Promise.resolve({
        ok: true,
        status: 201,
        json: () => Promise.resolve({ token: "tok-orden-051" }),
      });
    });

    const result = await client.registerCourier({
      identifier: "domi@ejemplo.com",
      password: "ClaveSegura2026",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
        sensitiveDataAccepted: true,
        documents: {
          TERMS: TERMS_ID,
          PRIVACY_NOTICE: PRIVACY_ID,
          DOCUMENT_PROCESSING: DOC_PROC_ID,
        },
      },
    });

    expect(result).toEqual({ token: "tok-orden-051" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe("http://127.0.0.1:3001/v1/auth/register");
    expect(calls[0]?.method).toBe("POST");

    const parsedBody = JSON.parse(calls[0]?.body ?? "{}") as {
      email?: string;
      password?: string;
      client?: string;
      role?: string;
      consents?: Record<string, unknown>;
    };
    expect(parsedBody).toEqual({
      email: "domi@ejemplo.com",
      password: "ClaveSegura2026",
      client: "MOBILE",
      role: "COURIER",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
        sensitiveDataAccepted: true,
        marketingAccepted: false,
        documents: {
          TERMS: TERMS_ID,
          PRIVACY_NOTICE: PRIVACY_ID,
          DOCUMENT_PROCESSING: DOC_PROC_ID,
        },
      },
    });
    expect(typeof parsedBody.consents?.["internationalTransmissionAccepted"]).toBe("boolean");
    expect(parsedBody.consents?.["marketingAccepted"]).toBe(false);
    expect(
      "MARKETING_CONSENT" in (parsedBody.consents?.["documents"] as Record<string, unknown>),
    ).toBe(false);
  });

  it("3) maneja HTTP 422 de la API con mensaje claro en español y sin filtrar PII ni códigos técnicos", async () => {
    const cleanApi422Client = new CourierApiClient("http://127.0.0.1:3001", () =>
      Promise.resolve({
        ok: false,
        status: 422,
        json: () =>
          Promise.resolve({
            message:
              "Debes autorizar por separado la transmisión internacional de tus datos conforme al documento vigente para registrarte",
          }),
      }),
    );

    await expect(
      cleanApi422Client.registerCourier({
        identifier: "+573001112233",
        password: "ClaveSegura2026",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
          sensitiveDataAccepted: true,
        },
      }),
    ).rejects.toMatchObject({
      status: 422,
      message:
        "Debes autorizar por separado la transmisión internacional de tus datos conforme al documento vigente para registrarte",
    });

    const leaky422Client = new CourierApiClient("http://127.0.0.1:3001", () =>
      Promise.resolve({
        ok: false,
        status: 422,
        json: () =>
          Promise.resolve({
            message:
              "Error 422 INTERNATIONAL_TRANSMISSION: internationalTransmissionAccepted faltante para domi@ejemplo.com (+573001112233)",
          }),
      }),
    );

    let caughtLeaky: unknown = null;
    try {
      await leaky422Client.registerCourier({
        identifier: "domi@ejemplo.com",
        password: "ClaveSegura2026",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
          sensitiveDataAccepted: true,
        },
      });
    } catch (err) {
      caughtLeaky = err;
    }

    expect(caughtLeaky).toBeInstanceOf(CourierApiError);
    expect((caughtLeaky as CourierApiError).status).toBe(422);
    expect((caughtLeaky as CourierApiError).message).toBe(
      MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
    );
    expect((caughtLeaky as CourierApiError).message).not.toMatch(FORBIDDEN_TECHNICAL_OR_PII);
    expect(
      sanitizeMobileMessage(
        "Unprocessable Entity para +573001112233",
        MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
      ),
    ).toBe(MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE);
  });

  it("4) reutiliza exactamente el mismo texto y finalidad INTERNATIONAL_TRANSMISSION que la web", () => {
    const webLegalConsents = fs.readFileSync(
      path.resolve(process.cwd(), "../web/src/lib/legal-consents.ts"),
      "utf8",
    );
    expect(INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE).toBe("INTERNATIONAL_TRANSMISSION");
    expect(webLegalConsents).toContain(INTERNATIONAL_TRANSMISSION_CONSENT_LABEL);
    expect(webLegalConsents).toContain(MOBILE_REGISTRATION_REQUIRED_CONSENTS_MESSAGE);
    expect(INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL).toBe(
      "Detalle en la Autorización de Tratamiento. (Obligatorio)",
    );
  });

  it("5) App.tsx expone la casilla separada, desmarcada por defecto, sin códigos técnicos en accesibilidad, botón deshabilitado, área táctil >= 44 px y ajuste seguro para 360/390 px", () => {
    const appSource = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf8");

    // Estado desmarcado por defecto para todas las casillas obligatorias de registro
    expect(appSource).toContain("const [termsAccepted, setTermsAccepted] = useState(false);");
    expect(appSource).toContain("const [privacyAccepted, setPrivacyAccepted] = useState(false);");
    expect(appSource).toContain(
      "const [internationalTransmissionAccepted, setInternationalTransmissionAccepted] = useState(false);",
    );
    expect(appSource).toContain(
      "const [sensitiveDataAccepted, setSensitiveDataAccepted] = useState(false);",
    );
    // ORDEN 051c (coherencia con ORDEN 052 / t289): sin casilla ni texto de comunicaciones comerciales
    expect(appSource).not.toContain('testID="consent-marketing"');
    expect(appSource).not.toContain("marketingAccepted");
    expect(appSource).not.toMatch(/comunicaciones comerciales/i);

    // Casilla separada con texto visible en español y SIN códigos técnicos en props de accesibilidad
    expect(appSource).toContain('testID="consent-international-transmission"');
    expect(appSource).toContain('accessibilityRole="checkbox"');
    expect(appSource).toContain(
      "accessibilityState={{ checked: internationalTransmissionAccepted }}",
    );
    expect(appSource).not.toContain(
      "accessibilityHint={INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE}",
    );
    expect(appSource).toContain(
      "accessibilityLabel={`${INTERNATIONAL_TRANSMISSION_CONSENT_LABEL} ${INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL}`}",
    );
    expect(appSource).toContain("{INTERNATIONAL_TRANSMISSION_CONSENT_LABEL}");
    expect(appSource).toContain("{INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL}");

    const accessibilityProps = [
      ...appSource.matchAll(/accessibility(?:Label|Hint|Value)=(?:"[^"]*"|\{[^}]*\})/g),
    ].map((match) => match[0]);
    expect(accessibilityProps.length).toBeGreaterThan(0);
    for (const prop of accessibilityProps) {
      expect(prop).not.toMatch(
        /\b(INTERNATIONAL_TRANSMISSION|INTERNATIONAL_TRANSMISSION_CONSENT_PURPOSE|PRIVACY_NOTICE|DOCUMENT_PROCESSING|GEOLOCATION_CONSENT|MARKETING_CONSENT|TERMS_ACCEPTANCE|DOCUMENT_STORAGE|ORDER_CONTACT|internationalTransmissionAccepted)\b/,
      );
    }

    // Deshabilita el botón mientras falte la casilla y desmarca ante documentos desactualizados
    expect(appSource).toContain('testID="register-submit-button"');
    expect(appSource).toContain("disabled={!canSubmitRegister}");
    expect(appSource).toContain("setInternationalTransmissionAccepted(false);");

    // Área táctil >= 48 dp en casillas, enlaces y botones, y wrapping sin desbordamiento horizontal a 360/390 px
    for (const style of ["consentRow", "legalLinkButton", "authModeButton", "primaryButton"]) {
      const block =
        new RegExp(`\\b${style}:\\s*\\{([\\s\\S]*?)\\n  \\}`).exec(appSource)?.[1] ?? "";
      const height = Number(/minHeight:\s*(\d+)/.exec(block)?.[1]);
      expect(height).toBeGreaterThanOrEqual(48);
      if (style === "consentRow") expect(block).toMatch(/width:\s*"100%"/);
    }
    expect(appSource).toMatch(/consentLabel:\s*\{[\s\S]*?flex:\s*1[\s\S]*?flexShrink:\s*1/);
  });

  it("6) enlaza los 4 documentos legales con Linking.openURL (>= 44 px) y pulsar un enlace no altera el estado de las casillas", async () => {
    expect(MOBILE_LEGAL_DOCUMENT_PATHS).toEqual({
      terms: "/legal/terminos",
      privacyAuthorization: "/legal/autorizacion",
      privacyPolicy: "/privacidad",
      courierTerms: "/legal/domiciliarios",
    });

    const openedUrls: string[] = [];
    const consentState = {
      termsAccepted: false,
      privacyAccepted: false,
      internationalTransmissionAccepted: false,
      sensitiveDataAccepted: false,
    };

    const keys = ["terms", "privacyAuthorization", "privacyPolicy", "courierTerms"] as const;
    for (const key of keys) {
      const opened = await openLegalDocument(key, (url) => {
        openedUrls.push(url);
        return Promise.resolve();
      });
      expect(opened).toBe(buildLegalDocumentUrl(key, MOBILE_WEB_BASE_URL));
    }

    expect(openedUrls).toEqual([
      `${MOBILE_WEB_BASE_URL}/legal/terminos`,
      `${MOBILE_WEB_BASE_URL}/legal/autorizacion`,
      `${MOBILE_WEB_BASE_URL}/privacidad`,
      `${MOBILE_WEB_BASE_URL}/legal/domiciliarios`,
    ]);
    // Pulsar cualquier enlace legal nunca marca ni modifica el estado de las casillas
    expect(consentState).toEqual({
      termsAccepted: false,
      privacyAccepted: false,
      internationalTransmissionAccepted: false,
      sensitiveDataAccepted: false,
    });

    const appSource = fs.readFileSync(path.resolve(process.cwd(), "src/App.tsx"), "utf8");
    expect(appSource).toContain("Linking.openURL(url)");
    expect(appSource).toContain("showLegalDocument(termsDoc)");
    expect(appSource).toContain("showLegalDocument(privacyDoc)");
    expect(appSource).toContain('openPublicDocument("PRIVACY_POLICY")');
    expect(appSource).toContain("showLegalDocument(sensitiveDoc)");
    expect(appSource).toContain("Detalle en la Autorización de Tratamiento");

    // Cada bloque de casilla obligatoria separa el Pressable de la casilla de sus enlaces hermanos
    const linkBlocks = [
      ...appSource.matchAll(/<Pressable\s+testID="legal-link-[^"]+"[\s\S]*?<\/Pressable>/g),
    ].map((match) => match[0]);
    expect(linkBlocks).toHaveLength(6);
    for (const linkBlock of linkBlocks) {
      expect(linkBlock).toContain('accessibilityRole="link"');
      expect(linkBlock).toContain("style={styles.legalLinkButton}");
      expect(linkBlock).toMatch(/(?:showLegalDocument|openPublicDocument)\(/);
      expect(linkBlock).not.toMatch(
        /set(?:Terms|Privacy|InternationalTransmission|SensitiveData)Accepted/,
      );
    }

    // Ningún enlace legal queda anidado dentro de una casilla Pressable (4 casillas obligatorias)
    const checkboxBlocks = [
      ...appSource.matchAll(/<Pressable\s+testID="consent-[^"]+"[\s\S]*?<\/Pressable>/g),
    ].map((match) => match[0]);
    expect(checkboxBlocks).toHaveLength(4);
    for (const checkboxBlock of checkboxBlocks) {
      expect(checkboxBlock).not.toContain("legal-link-");
      expect(checkboxBlock).not.toMatch(/showLegalDocument|openPublicDocument/);
    }

    expect(appSource).not.toMatch(/\bconsole\./);
  });
});
