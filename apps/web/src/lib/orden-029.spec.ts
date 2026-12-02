import fs from "node:fs";
import path from "node:path";
import { NextRequest } from "next/server";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DELETE, GET, PATCH, POST, PUT } from "../app/api/proxy/[...path]/route.js";
import { ProxyError } from "./api-client.js";
import {
  buildPublicDirectoryPath,
  buildWhatsAppUrl,
  canEditBranchPublicPhone,
  clearBranchPublicPhone,
  createPublicPhoneEditorState,
  fetchPublicDirectoryPage,
  normalizeAndValidateClientPublicPhone,
  PUBLIC_DIRECTORY_EMPTY_MESSAGE,
  PUBLIC_DIRECTORY_ERROR_MESSAGE,
  PUBLIC_DIRECTORY_RATE_LIMIT_MESSAGE,
  PUBLIC_PHONE_CLEARED_MESSAGE,
  PUBLIC_PHONE_FORBIDDEN_MESSAGE,
  PUBLIC_PHONE_HELPER_TEXT,
  PUBLIC_PHONE_INVALID_MESSAGE,
  PUBLIC_PHONE_SAVED_MESSAGE,
  publicPhoneEditorReducer,
  resolvePublicDirectoryError,
  resolvePublicPhoneSaveError,
  saveBranchPublicPhone,
  WHATSAPP_INITIAL_TEXT,
} from "./public-directory.js";
import { BranchPublicPhoneView, PublicRestaurantDirectoryView } from "./public-directory-views.js";

const noop = () => undefined;

describe("ORDEN 029 — Directorio público web (/cliente/pedir), Mi negocio (WhatsApp público) y proxy", () => {
  it("1) renderiza la lista del directorio con claves exactas, wa.me correcto, sin neighborhood si es null y escapando HTML", () => {
    const html = renderToStaticMarkup(
      createElement(PublicRestaurantDirectoryView, {
        searchInput: "",
        activeQuery: "",
        items: [
          {
            tradeName: "Asados El Fogón",
            branchName: "Sede Principal",
            neighborhood: "Centro Histórico",
            whatsapp: "+573001234567",
          },
          {
            tradeName: 'Arepas <script>alert("x")</script>',
            branchName: "Sucursal Norte",
            neighborhood: null,
            whatsapp: "+573159876543",
          },
        ],
        total: 5,
        loading: false,
        loadingMore: false,
        errorMessage: "",
        onSearchInputChange: noop,
        onSearchSubmit: noop,
        onClearSearch: noop,
        onRetry: noop,
        onLoadMore: noop,
      }),
    );

    const expectedHref1 = `https://wa.me/573001234567?text=${encodeURIComponent(WHATSAPP_INITIAL_TEXT)}`;
    const expectedHref2 = `https://wa.me/573159876543?text=${encodeURIComponent(WHATSAPP_INITIAL_TEXT)}`;

    expect(html).toContain("Asados El Fogón");
    expect(html).toContain("Sede Principal");
    expect(html).toContain("Centro Histórico");
    expect(html).toContain(`href="${expectedHref1}"`);
    expect(html).toContain(`href="${expectedHref2}"`);
    expect(html).toContain('target="_blank"');
    expect(html).toContain('rel="noopener noreferrer"');
    expect(html).toContain("Escribir por WhatsApp");

    // El segundo ítem tiene neighborhood: null -> solo debe aparecer 1 nodo de neighborhood en total
    const neighborhoodMatches = html.match(/data-testid="directory-neighborhood"/g) ?? [];
    expect(neighborhoodMatches).toHaveLength(1);

    // Escapa texto como texto, sin inyección HTML
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");

    // Paginación "Ver más" visible porque items.length (2) < total (5)
    expect(html).toContain('data-testid="directory-load-more-btn"');
    expect(html).toContain("Ver más");
    expect(html).toContain("Mostrando 2 de 5");
  });

  it("2) construye wa.me y query codificada, y fetchPublicDirectoryPage soporta q, offset ('Ver más') y lista blanca", async () => {
    expect(buildWhatsAppUrl("+57 300 123 4567")).toBe(
      `https://wa.me/573001234567?text=${encodeURIComponent(WHATSAPP_INITIAL_TEXT)}`,
    );
    expect(buildWhatsAppUrl("3001234567")).toBeNull();
    expect(buildWhatsAppUrl("+12025550123")).toBeNull();

    expect(buildPublicDirectoryPath({ q: "  café 100% & más  ", limit: 99, offset: 20 })).toBe(
      "public/restaurants?limit=50&offset=20&q=caf%C3%A9%20100%25%20%26%20m%C3%A1s",
    );

    const originalFetch = globalThis.fetch;
    const calledUrls: string[] = [];
    globalThis.fetch = (input: string | URL | Request) => {
      calledUrls.push(
        typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      );
      return Promise.resolve(
        new Response(
          JSON.stringify({
            items: [
              {
                tradeName: "Comercio Demo",
                branchName: "Centro",
                neighborhood: "Parque",
                whatsapp: "+573001112233",
                id: "no-debe-filtrarse",
                nit: "9001234567",
              },
            ],
            total: 25,
            limit: 20,
            offset: 20,
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
    };

    try {
      const page = await fetchPublicDirectoryPage({ q: "asados 100%", limit: 20, offset: 20 });
      expect(calledUrls).toEqual([
        "/api/proxy/public/restaurants?limit=20&offset=20&q=asados%20100%25",
      ]);
      expect(page).toEqual({
        items: [
          {
            tradeName: "Comercio Demo",
            branchName: "Centro",
            neighborhood: "Parque",
            whatsapp: "+573001112233",
          },
        ],
        total: 25,
        limit: 20,
        offset: 20,
      });
      expect(Object.keys(page.items[0] ?? {}).sort()).toEqual([
        "branchName",
        "neighborhood",
        "tradeName",
        "whatsapp",
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("3) renderiza estados vacío, sin resultados, error con reintento y 429 en español", () => {
    const emptyDefaultHtml = renderToStaticMarkup(
      createElement(PublicRestaurantDirectoryView, {
        searchInput: "",
        activeQuery: "",
        items: [],
        total: 0,
        loading: false,
        loadingMore: false,
        errorMessage: "",
        onSearchInputChange: noop,
        onSearchSubmit: noop,
        onClearSearch: noop,
        onRetry: noop,
        onLoadMore: noop,
      }),
    );
    expect(emptyDefaultHtml).toContain(PUBLIC_DIRECTORY_EMPTY_MESSAGE);
    expect(emptyDefaultHtml).not.toContain('data-testid="directory-load-more-btn"');

    const emptySearchHtml = renderToStaticMarkup(
      createElement(PublicRestaurantDirectoryView, {
        searchInput: "pizza",
        activeQuery: "pizza",
        items: [],
        total: 0,
        loading: false,
        loadingMore: false,
        errorMessage: "",
        onSearchInputChange: noop,
        onSearchSubmit: noop,
        onClearSearch: noop,
        onRetry: noop,
        onLoadMore: noop,
      }),
    );
    expect(emptySearchHtml).toContain("Sin resultados para &quot;pizza&quot;");

    const rateLimitMsg = resolvePublicDirectoryError(new ProxyError("Too Many Requests", 429));
    expect(rateLimitMsg).toBe(PUBLIC_DIRECTORY_RATE_LIMIT_MESSAGE);
    expect(resolvePublicDirectoryError(new ProxyError("Server Error", 500))).toBe(
      PUBLIC_DIRECTORY_ERROR_MESSAGE,
    );

    const rateLimitHtml = renderToStaticMarkup(
      createElement(PublicRestaurantDirectoryView, {
        searchInput: "",
        activeQuery: "",
        items: [],
        total: 0,
        loading: false,
        loadingMore: false,
        errorMessage: rateLimitMsg,
        onSearchInputChange: noop,
        onSearchSubmit: noop,
        onClearSearch: noop,
        onRetry: noop,
        onLoadMore: noop,
      }),
    );
    expect(rateLimitHtml).toContain("Demasiadas consultas, intenta en un minuto");
    expect(rateLimitHtml).toContain('data-testid="directory-retry-btn"');
    expect(rateLimitHtml).toContain("Reintentar");
  });

  it("4) Mi negocio: OWNER ve el editor con valor inicial, ayuda, Guardar y Quitar; MANAGER/OPERATOR solo lectura sin editor", () => {
    expect(canEditBranchPublicPhone({ membershipRole: "OWNER" })).toBe(true);
    expect(canEditBranchPublicPhone({ membershipRole: "MANAGER" })).toBe(false);
    expect(canEditBranchPublicPhone({ membershipRole: "OPERATOR" })).toBe(false);
    expect(canEditBranchPublicPhone(undefined)).toBe(false);

    const ownerHtml = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: "+573001234567",
        membershipRole: "OWNER",
        inputValue: "+573001234567",
        saving: false,
        clearing: false,
        errorMessage: "",
        successMessage: "WhatsApp público guardado correctamente.",
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
      }),
    );
    expect(ownerHtml).toContain('data-testid="branch-public-phone-form"');
    expect(ownerHtml).toContain("WhatsApp público de la sucursal (Principal)");
    expect(ownerHtml).toContain('value="+573001234567"');
    expect(ownerHtml).toContain(PUBLIC_PHONE_HELPER_TEXT);
    expect(ownerHtml).toContain('data-testid="save-public-phone-btn"');
    expect(ownerHtml).toContain('data-testid="clear-public-phone-btn"');
    expect(ownerHtml).toContain("Guardar");
    expect(ownerHtml).toContain("Quitar");
    expect(ownerHtml).toContain("WhatsApp público guardado correctamente.");

    for (const nonOwnerRole of ["MANAGER", "OPERATOR", undefined] as const) {
      const readOnlyHtml = renderToStaticMarkup(
        createElement(BranchPublicPhoneView, {
          branchName: "Principal",
          publicPhone: "+573001234567",
          membershipRole: nonOwnerRole,
          inputValue: "+573001234567",
          saving: false,
          clearing: false,
          errorMessage: "",
          successMessage: "",
          onInputChange: noop,
          onSubmit: noop,
          onClear: noop,
        }),
      );
      expect(readOnlyHtml).toContain('data-testid="branch-public-phone-readonly"');
      expect(readOnlyHtml).not.toContain('data-testid="branch-public-phone-form"');
      expect(readOnlyHtml).not.toContain("<input");
      expect(readOnlyHtml).not.toContain('data-testid="save-public-phone-btn"');
      expect(readOnlyHtml).not.toContain('data-testid="clear-public-phone-btn"');
    }
  });

  it("5) Mi negocio: validación cliente, PATCH guardar, Quitar envía '', 422 muestra mensaje del servidor y 404 en español", async () => {
    expect(normalizeAndValidateClientPublicPhone("+57 300 444 5566")).toEqual({
      ok: true,
      value: "+573004445566",
    });
    expect(normalizeAndValidateClientPublicPhone("3004445566")).toEqual({
      ok: false,
      message: PUBLIC_PHONE_INVALID_MESSAGE,
    });
    expect(normalizeAndValidateClientPublicPhone("+12025550123")).toEqual({
      ok: false,
      message: PUBLIC_PHONE_INVALID_MESSAGE,
    });

    expect(
      resolvePublicPhoneSaveError(
        new ProxyError(
          "El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos",
          422,
        ),
      ),
    ).toBe("El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos");
    expect(resolvePublicPhoneSaveError(new ProxyError("Not Found", 404))).toBe(
      PUBLIC_PHONE_FORBIDDEN_MESSAGE,
    );

    const originalFetch = globalThis.fetch;
    const calls: Array<{ url: string; method: string; body: string }> = [];
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      calls.push({
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        method: init?.method ?? "GET",
        body: typeof init?.body === "string" ? init.body : "",
      });
      if (calls.length === 1) {
        return Promise.resolve(
          new Response(JSON.stringify({ publicPhone: "+573004445566" }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      if (calls.length === 2) {
        return Promise.resolve(
          new Response(JSON.stringify({ publicPhone: null }), {
            status: 200,
            headers: { "content-type": "application/json" },
          }),
        );
      }
      return Promise.resolve(
        new Response(
          JSON.stringify({
            message: "El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos",
          }),
          { status: 422, headers: { "content-type": "application/json" } },
        ),
      );
    };

    try {
      const saved = await saveBranchPublicPhone({
        restaurantId: "rest-1",
        branchId: "branch-1",
        publicPhone: "+573004445566",
        publicationConsent: true,
      });
      expect(saved).toEqual({ publicPhone: "+573004445566" });

      const cleared = await clearBranchPublicPhone({
        restaurantId: "rest-1",
        branchId: "branch-1",
      });
      expect(cleared).toEqual({ publicPhone: null });

      let server422Error = "";
      try {
        await saveBranchPublicPhone({
          restaurantId: "rest-1",
          branchId: "branch-1",
          publicPhone: "malo",
          publicationConsent: true,
        });
      } catch (err) {
        server422Error = resolvePublicPhoneSaveError(err);
      }
      expect(server422Error).toBe(
        "El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos",
      );

      expect(calls).toEqual([
        {
          url: "/api/proxy/restaurants/rest-1/branches/branch-1/public-phone",
          method: "PATCH",
          body: JSON.stringify({ publicPhone: "+573004445566", publicationConsent: true }),
        },
        {
          url: "/api/proxy/restaurants/rest-1/branches/branch-1/public-phone",
          method: "PATCH",
          body: JSON.stringify({ publicPhone: "" }),
        },
        {
          url: "/api/proxy/restaurants/rest-1/branches/branch-1/public-phone",
          method: "PATCH",
          body: JSON.stringify({ publicPhone: "malo", publicationConsent: true }),
        },
      ]);
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it("6) proxy web permite PATCH restaurants/:id/branches/:branchId/public-phone exacto y GET public/restaurants, bloqueando el resto con 404", async () => {
    const originalFetch = globalThis.fetch;
    const originalServerApiBaseUrl = process.env["API_BASE_URL"];
    process.env["API_BASE_URL"] = "https://api.domigoo.test";

    const fetched: Array<{ method: string; url: string; body: string | undefined }> = [];
    globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
      fetched.push({
        method: init?.method ?? "GET",
        url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
        body: typeof init?.body === "string" ? init.body : undefined,
      });
      return Promise.resolve(
        new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
    };

    try {
      const patchOk = await PATCH(
        new NextRequest(
          "http://localhost:3000/api/proxy/restaurants/rest_1/branches/branch-1/public-phone",
          {
            method: "PATCH",
            body: JSON.stringify({ publicPhone: "+573001234567" }),
          },
        ),
        {
          params: Promise.resolve({
            path: ["restaurants", "rest_1", "branches", "branch-1", "public-phone"],
          }),
        },
      );
      expect(patchOk.status).toBe(200);

      const getPublicOk = await GET(
        new NextRequest("http://localhost:3000/api/proxy/public/restaurants?q=asados&limit=20", {
          method: "GET",
        }),
        { params: Promise.resolve({ path: ["public", "restaurants"] }) },
      );
      expect(getPublicOk.status).toBe(200);

      expect(fetched).toEqual([
        {
          method: "PATCH",
          url: "https://api.domigoo.test/v1/restaurants/rest_1/branches/branch-1/public-phone",
          body: JSON.stringify({ publicPhone: "+573001234567" }),
        },
        {
          method: "GET",
          url: "https://api.domigoo.test/v1/public/restaurants?q=asados&limit=20",
          body: undefined,
        },
      ]);

      // Métodos distintos a PATCH en public-phone -> 404
      const wrongMethods: Array<{ handler: typeof GET; method: string }> = [
        { handler: GET, method: "GET" },
        { handler: POST, method: "POST" },
        { handler: PUT, method: "PUT" },
        { handler: DELETE, method: "DELETE" },
      ];
      for (const { handler, method } of wrongMethods) {
        const res = await handler(
          new NextRequest(
            "http://localhost:3000/api/proxy/restaurants/rest_1/branches/branch-1/public-phone",
            { method, ...(method === "GET" ? {} : { body: "{}" }) },
          ),
          {
            params: Promise.resolve({
              path: ["restaurants", "rest_1", "branches", "branch-1", "public-phone"],
            }),
          },
        );
        expect(res.status).toBe(404);
      }

      // Otras acciones, comodines, ids inválidos y otros public/* -> 404
      const blockedPaths: Array<{ handler: typeof GET; method: string; segments: string[] }> = [
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "rest_1", "branches", "branch-1", "other"],
        },
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "rest_1", "branches", "branch-1"],
        },
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "rest_1", "branches", "branch-1", "public-phone", "extra"],
        },
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "..", "branches", "branch-1", "public-phone"],
        },
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "rest%3F1", "branches", "branch-1", "public-phone"],
        },
        {
          handler: PATCH,
          method: "PATCH",
          segments: ["restaurants", "rest_1", "branches", "a".repeat(65), "public-phone"],
        },
        { handler: GET, method: "GET", segments: ["public", "other"] },
        { handler: GET, method: "GET", segments: ["public", "restaurants", "rest_1"] },
        { handler: POST, method: "POST", segments: ["public", "restaurants"] },
      ];
      for (const { handler, method, segments } of blockedPaths) {
        const res = await handler(
          new NextRequest(`http://localhost:3000/api/proxy/${segments.join("/")}`, {
            method,
            ...(method === "GET" ? {} : { body: "{}" }),
          }),
          { params: Promise.resolve({ path: segments }) },
        );
        expect(res.status).toBe(404);
      }

      expect(fetched).toHaveLength(2);
    } finally {
      globalThis.fetch = originalFetch;
      if (originalServerApiBaseUrl === undefined) {
        delete process.env["API_BASE_URL"];
      } else {
        process.env["API_BASE_URL"] = originalServerApiBaseUrl;
      }
    }
  });

  it("7) sin dangerouslySetInnerHTML y CSS Futuro Urbano garantiza objetivos >= 44px y sin desborde en 360px/390px", () => {
    const clientPortal = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/client-portal.tsx"),
      "utf8",
    );
    const restaurantPortal = fs.readFileSync(
      path.resolve(process.cwd(), "src/components/restaurant-portal.tsx"),
      "utf8",
    );
    const views = fs.readFileSync(
      path.resolve(process.cwd(), "src/lib/public-directory-views.ts"),
      "utf8",
    );
    for (const src of [clientPortal, restaurantPortal, views]) {
      expect(src).not.toContain("dangerouslySetInnerHTML");
    }

    const css = fs.readFileSync(path.resolve(process.cwd(), "src/styles/domigoo.css"), "utf8");
    expect(css).toMatch(/\.dg-btn\s*\{[^}]*min-height:\s*48px/);
    expect(css).toMatch(/\.dg-directory-wa-btn\s*\{[^}]*min-height:\s*48px/);
    expect(css).toMatch(/\.dg-directory-card\s*\{[^}]*min-width:\s*0/);
    expect(css).toMatch(/\.dg-directory-card\s*\{[^}]*overflow-wrap:\s*anywhere/);
  });

  it("8) ORDEN 029b — guardar un número distinto y Quitar conservan la confirmación tras refrescar branches/mine; editar o cambiar de sucursal limpia los mensajes", () => {
    // 1. Estado inicial de la sucursal b-1 sin WhatsApp público
    let state = createPublicPhoneEditorState("branch-1", "");
    state = publicPhoneEditorReducer(state, { type: "input_change", value: "+57 300 444 5566" });
    state = publicPhoneEditorReducer(state, { type: "save_start" });
    state = publicPhoneEditorReducer(state, {
      type: "save_success",
      publicPhone: "+573004445566",
    });
    // Simula el efecto disparado cuando loadMyBranches() actualiza activeBranch.publicPhone al valor NUEVO
    state = publicPhoneEditorReducer(state, {
      type: "sync_branch",
      branchId: "branch-1",
      publicPhone: "+573004445566",
    });

    expect(state.inputValue).toBe("+573004445566");
    expect(state.errorMessage).toBe("");
    expect(state.successMessage).toBe(PUBLIC_PHONE_SAVED_MESSAGE);

    const savedHtml = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: "+573004445566",
        membershipRole: "OWNER",
        inputValue: state.inputValue,
        saving: state.saving,
        clearing: state.clearing,
        errorMessage: state.errorMessage,
        successMessage: state.successMessage,
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
      }),
    );
    expect(savedHtml).toContain('role="status"');
    expect(savedHtml).toContain("WhatsApp público guardado correctamente.");

    // 2. Quitar el número: loadMyBranches() devuelve publicPhone vacío para la misma sucursal -> conserva confirmación
    state = publicPhoneEditorReducer(state, { type: "clear_start" });
    state = publicPhoneEditorReducer(state, { type: "clear_success" });
    state = publicPhoneEditorReducer(state, {
      type: "sync_branch",
      branchId: "branch-1",
      publicPhone: "",
    });

    expect(state.inputValue).toBe("");
    expect(state.errorMessage).toBe("");
    expect(state.successMessage).toBe(PUBLIC_PHONE_CLEARED_MESSAGE);

    const clearedHtml = renderToStaticMarkup(
      createElement(BranchPublicPhoneView, {
        branchName: "Principal",
        publicPhone: null,
        membershipRole: "OWNER",
        inputValue: state.inputValue,
        saving: state.saving,
        clearing: state.clearing,
        errorMessage: state.errorMessage,
        successMessage: state.successMessage,
        onInputChange: noop,
        onSubmit: noop,
        onClear: noop,
      }),
    );
    expect(clearedHtml).toContain('role="status"');
    expect(clearedHtml).toContain(
      "WhatsApp público quitado. Esta sucursal ya no aparece en el directorio.",
    );

    // 3. Al editar el campo, se limpia el mensaje de confirmación anterior
    state = publicPhoneEditorReducer(state, { type: "input_change", value: "+573159998877" });
    expect(state.successMessage).toBe("");
    expect(state.errorMessage).toBe("");

    // 4. Al cambiar a otra sucursal (branch-2), se reinicia input y se limpian mensajes de éxito/error
    state = publicPhoneEditorReducer(state, {
      type: "save_success",
      publicPhone: "+573159998877",
    });
    expect(state.successMessage).toBe(PUBLIC_PHONE_SAVED_MESSAGE);
    state = publicPhoneEditorReducer(state, {
      type: "sync_branch",
      branchId: "branch-2",
      publicPhone: "+573101112233",
    });
    expect(state.branchId).toBe("branch-2");
    expect(state.inputValue).toBe("+573101112233");
    expect(state.successMessage).toBe("");
    expect(state.errorMessage).toBe("");
  });
});
