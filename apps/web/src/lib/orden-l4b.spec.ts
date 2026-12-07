import fs from "node:fs";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { buildLoginPayload } from "./contracts.js";
import {
  CUSTOMER_DATA_DECLARATION_LABEL,
  CUSTOMER_DATA_DECLARATION_REQUIRED_CODE,
  withCustomerDataDeclaration,
  readPresentedLegalNotice,
} from "./customer-data-declaration.js";
import {
  buildRegisterPayload,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  REGISTRATION_REQUIRED_CONSENTS_MESSAGE,
} from "./legal-consents.js";
import {
  clearBranchPublicPhone,
  createPublicPhoneEditorState,
  PUBLIC_PHONE_CONSENT_LABEL,
  PUBLIC_PHONE_CONSENT_REQUIRED_CODE,
  PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE,
  PUBLIC_PHONE_UNAUTHORIZED_NOTICE,
  publicPhoneEditorReducer,
  saveBranchPublicPhone,
} from "./public-directory.js";
import { BranchPublicPhoneView } from "./public-directory-views.js";

const noop = () => undefined;
const read = (rel: string) => fs.readFileSync(path.resolve(process.cwd(), rel), "utf8");

describe("L4-B — ORDEN 044 (finalidades separadas), 041 (declaración por pedido) y 042 (WhatsApp público)", () => {
  it("044: el registro envía la transmisión internacional como clave propia, sin renombrar las existentes", () => {
    const payload = buildRegisterPayload({
      credentials: buildLoginPayload("persona@ejemplo.com", "ClaveSegura2026", "WEB"),
      role: "CUSTOMER",
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
      sensitiveDataAccepted: false,
      documents: { TERMS: "t", PRIVACY_NOTICE: "p" },
    });
    expect(payload.consents).toEqual({
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
      marketingAccepted: false,
      documents: { TERMS: "t", PRIVACY_NOTICE: "p" },
    });
    // Cada finalidad tiene su propia casilla: la transmisión no se deduce de privacyAccepted.
    const notGiven = buildRegisterPayload({
      credentials: buildLoginPayload("persona@ejemplo.com", "ClaveSegura2026", "WEB"),
      role: "CUSTOMER",
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: false,
      sensitiveDataAccepted: false,
      documents: { TERMS: "t", PRIVACY_NOTICE: "p" },
    });
    expect(notGiven.consents.internationalTransmissionAccepted).toBe(false);
    expect(notGiven.consents.marketingAccepted).toBe(false);
    expect(INTERNATIONAL_TRANSMISSION_CONSENT_LABEL).toContain("documento vigente");
    expect(INTERNATIONAL_TRANSMISSION_CONSENT_LABEL).not.toContain("Estados Unidos");
    expect(REGISTRATION_REQUIRED_CONSENTS_MESSAGE).toContain("transmisión internacional");
  });

  it("044/052: role-auth-card tiene casilla separada de transmisión internacional sin marcar, desmarca en 422 y no incluye casilla de comunicaciones comerciales", () => {
    const card = read("src/components/role-auth-card.tsx");
    expect(card).toContain('name="internationalTransmissionAccepted"');
    expect(card).toContain('data-testid="consent-international-transmission"');
    expect(card).toMatch(
      /const \[internationalTransmissionAccepted, setInternationalTransmissionAccepted\] =\s*useState\(false\)/,
    );
    expect(card).toContain(
      "!termsAccepted || !privacyAccepted || !internationalTransmissionAccepted",
    );
    expect(card).toContain("setInternationalTransmissionAccepted(false);");
    // ORDEN 052 (t289): la casilla de comunicaciones comerciales se retira del registro web.
    expect(card).not.toContain("marketingAccepted");
    expect(card).not.toMatch(/comunicaciones comerciales/i);
    expect(card).not.toMatch(/defaultChecked/);
  });

  it("041: solo un true literal agrega la declaración; el portal la pide sin marcar y la desmarca tras publicar", () => {
    const base = { mode: "OPEN", customerName: "Cliente Ficticio" };
    const identity = {
      id: "1c3f1dd2-0472-4e80-ac63-5e305e3e34e6",
      version: "v1",
      contentHash: "a".repeat(64),
    };
    const notice = readPresentedLegalNotice(
      { ...identity, content: "Texto sintético vigente", kind: "ORDER_CONTACT_NOTICE" },
      "ORDER_CONTACT_NOTICE",
    );
    expect(notice).not.toBeNull();
    expect(
      readPresentedLegalNotice(
        { ...identity, content: "", kind: "ORDER_CONTACT_NOTICE" },
        "ORDER_CONTACT_NOTICE",
      ),
    ).toBeNull();
    expect(withCustomerDataDeclaration(base, false, notice)).toBeNull();
    expect(withCustomerDataDeclaration(base, true, null)).toBeNull();
    expect(withCustomerDataDeclaration(base, true, notice)).toEqual({
      ...base,
      customerDataDeclaration: true,
      customerContactNotice: identity,
    });
    expect(CUSTOMER_DATA_DECLARATION_REQUIRED_CODE).toBe("CUSTOMER_DATA_DECLARATION_REQUIRED");
    expect(CUSTOMER_DATA_DECLARATION_LABEL).toContain("WhatsApp");
    expect(CUSTOMER_DATA_DECLARATION_LABEL).toContain("obtuve su autorización afirmativa");
    // El modelo no cambia: el texto no habla de cobros ni de pagos a DOMIGOO.
    expect(CUSTOMER_DATA_DECLARATION_LABEL).not.toMatch(/pago|cobr|tarjeta/i);

    const portal = read("src/components/restaurant-portal.tsx");
    expect(portal).toContain(
      "const [customerDataDeclared, setCustomerDataDeclared] = useState(false);",
    );
    expect(portal).toContain('data-testid="customer-data-declaration-checkbox"');
    expect(portal).toContain(
      'callProxy<unknown>("legal-documents/current/ORDER_CONTACT_NOTICE", "GET")',
    );
    expect(portal).toContain("{contactNotice.content}");
    expect(portal).toContain("{restaurantTermsDocument.content}");
    expect(portal).toContain("setCustomerDataDeclared(false);");
  });

  it("042: la casilla de publicación solo aparece marcada si el número vigente está autorizado; cambiar el número la desmarca", () => {
    expect(createPublicPhoneEditorState("b-1", "+573001234567").publicationConsent).toBe(false);
    expect(createPublicPhoneEditorState("b-1", "+573001234567", true).publicationConsent).toBe(
      true,
    );
    expect(createPublicPhoneEditorState("b-1", "", true).publicationConsent).toBe(false);

    let state = createPublicPhoneEditorState("b-1", "+573001234567", true);
    state = publicPhoneEditorReducer(state, { type: "input_change", value: "+573001234567" });
    expect(state.publicationConsent).toBe(true);
    state = publicPhoneEditorReducer(state, { type: "input_change", value: "+573009998877" });
    expect(state.publicationConsent).toBe(false);
    state = publicPhoneEditorReducer(state, { type: "consent_change", checked: true });
    expect(state.publicationConsent).toBe(true);
    state = publicPhoneEditorReducer(state, {
      type: "clear_success",
      message: PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE,
    });
    expect(state.publicationConsent).toBe(false);
    expect(state.successMessage).toBe(PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE);

    // Cambio de sucursal: hereda la autorización del servidor, nunca la de la sucursal anterior.
    state = publicPhoneEditorReducer(state, { type: "consent_change", checked: true });
    state = publicPhoneEditorReducer(state, {
      type: "sync_branch",
      branchId: "b-2",
      publicPhone: "+573101112233",
    });
    expect(state.publicationConsent).toBe(false);
  });

  it("042: el editor muestra la casilla, avisa del número heredado sin autorización y el PATCH lleva publicationConsent solo al guardar", async () => {
    const legacyHtml = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: "+573001234567",
        membershipRole: "OWNER",
        inputValue: "+573001234567",
        saving: false,
        clearing: false,
        errorMessage: "",
        successMessage: "",
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
        publicationAuthorized: false,
        publicationConsent: false,
        onConsentChange: noop,
      }),
    );
    expect(legacyHtml).toContain('data-testid="branch-public-phone-consent-checkbox"');
    expect(legacyHtml).toContain(PUBLIC_PHONE_CONSENT_LABEL);
    expect(legacyHtml).toContain(PUBLIC_PHONE_UNAUTHORIZED_NOTICE);
    expect(legacyHtml).not.toMatch(/name="publicationConsent"[^>]*checked/);

    const authorizedHtml = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: "+573001234567",
        membershipRole: "OWNER",
        inputValue: "+573001234567",
        saving: false,
        clearing: false,
        errorMessage: "",
        successMessage: "",
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
        publicationAuthorized: true,
        publicationConsent: true,
        onConsentChange: noop,
      }),
    );
    expect(authorizedHtml).not.toContain(PUBLIC_PHONE_UNAUTHORIZED_NOTICE);
    expect(authorizedHtml).toMatch(/name="publicationConsent"[^>]*checked/);

    const readOnlyLegacy = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: "+573001234567",
        membershipRole: "MANAGER",
        inputValue: "",
        saving: false,
        clearing: false,
        errorMessage: "",
        successMessage: "",
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
        publicationAuthorized: false,
      }),
    );
    expect(readOnlyLegacy).toContain(PUBLIC_PHONE_UNAUTHORIZED_NOTICE);
    expect(readOnlyLegacy).not.toContain("<input");

    expect(PUBLIC_PHONE_CONSENT_REQUIRED_CODE).toBe("PUBLIC_PHONE_CONSENT_REQUIRED");
    const originalFetch = globalThis.fetch;
    const bodies: string[] = [];
    globalThis.fetch = (_input: string | URL | Request, init?: RequestInit) => {
      bodies.push(typeof init?.body === "string" ? init.body : "");
      return Promise.resolve(
        new Response(JSON.stringify({ publicPhone: null, publicationAuthorized: false }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };
    try {
      await saveBranchPublicPhone({
        restaurantId: "r-1",
        branchId: "b-1",
        publicPhone: "+573001234567",
        publicationConsent: true,
      });
      await clearBranchPublicPhone({ restaurantId: "r-1", branchId: "b-1" });
    } finally {
      globalThis.fetch = originalFetch;
    }
    expect(bodies).toEqual([
      JSON.stringify({ publicPhone: "+573001234567", publicationConsent: true }),
      JSON.stringify({ publicPhone: "" }),
    ]);
  });

  it("UI: casillas con área táctil >= 44 px y fila de acciones del registro fija al pie en celular", () => {
    const css = read("src/styles/domigoo.css");
    expect(css).toMatch(/\.dg-check-row--touch\s*\{[^}]*min-height:\s*44px/);
    expect(css).toMatch(
      /\.dg-auth-form > \.dg-btn-row\s*\{[^}]*position:\s*sticky[^}]*bottom:\s*0/,
    );
  });
});
