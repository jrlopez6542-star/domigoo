import {
  buildHoursSlots,
  buildRestaurantRegisterPayload,
  insideTocancipa,
  normalizePhone,
  OnboardingError,
  RestaurantOnboardingClient,
  restaurantRegistrationDocuments,
  siteProblems,
  type SiteInput,
} from "./restaurant-onboarding";

const origin = "https://api.domigoo.test";
const R = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

type Call = { url: string; method?: string; body?: unknown; auth?: string };
function fake(responses: Array<{ status: number; body: unknown }>, calls: Call[] = []) {
  return (
    url: string,
    init?: { method?: string; body?: string; headers?: Record<string, string> },
  ) => {
    calls.push({
      url,
      ...(init?.method ? { method: init.method } : {}),
      ...(init?.body ? { body: JSON.parse(init.body) as unknown } : {}),
      ...(init?.headers?.["authorization"] ? { auth: init.headers["authorization"] } : {}),
    });
    const next = responses.shift() ?? { status: 500, body: {} };
    return Promise.resolve({
      ok: next.status >= 200 && next.status < 300,
      status: next.status,
      json: () => Promise.resolve(next.body),
    });
  };
}

const site: SiteInput = {
  legalName: "Asadero de Prueba SAS",
  tradeName: "Asadero de Prueba",
  nit: "900.123.456-7",
  email: "Restaurante@Example.Invalid",
  phoneE164: "300 000 0000",
  establishmentName: "Asadero de Prueba",
  branchName: "Centro",
  addressLine: "Dirección ficticia 1",
  longitude: -73.9132,
  latitude: 4.9655,
};

describe("registro nativo de restaurante (decisión 7)", () => {
  it("elige los mismos documentos que la web y exige que existan", () => {
    const docs = [
      { id: "t", kind: "TERMS", version: "1" },
      { id: "tr", kind: "TERMS_RESTAURANT", version: "1" },
      { id: "pn", kind: "PRIVACY_NOTICE", version: "1" },
    ];
    expect(restaurantRegistrationDocuments(docs)).toEqual({
      TERMS_RESTAURANT: "tr",
      PRIVACY_NOTICE: "pn",
    });
    expect(
      restaurantRegistrationDocuments([
        ...docs,
        { id: "dpa", kind: "DATA_PROCESSING_AUTH", version: "1" },
      ]),
    ).toEqual({ TERMS_RESTAURANT: "tr", DATA_PROCESSING_AUTH: "dpa" });
    expect(() => restaurantRegistrationDocuments(docs.slice(0, 1))).toThrow(OnboardingError);
  });

  it("las tres aceptaciones son obligatorias y separadas; marketing siempre false", () => {
    const base = {
      identifier: "dueno@example.invalid",
      password: "clave-de-prueba-12",
      documents: { TERMS: "t" },
    };
    for (const consents of [
      { termsAccepted: false, privacyAccepted: true, internationalTransmissionAccepted: true },
      { termsAccepted: true, privacyAccepted: false, internationalTransmissionAccepted: true },
      { termsAccepted: true, privacyAccepted: true, internationalTransmissionAccepted: false },
    ]) {
      expect(() => buildRestaurantRegisterPayload({ ...base, consents })).toThrow(OnboardingError);
    }
    const all = {
      termsAccepted: true,
      privacyAccepted: true,
      internationalTransmissionAccepted: true,
    };
    expect(buildRestaurantRegisterPayload({ ...base, consents: all })).toEqual({
      email: "dueno@example.invalid",
      password: "clave-de-prueba-12",
      client: "MOBILE",
      role: "RESTAURANT",
      consents: { ...all, marketingAccepted: false, documents: { TERMS: "t" } },
    });
    expect(
      buildRestaurantRegisterPayload({ ...base, identifier: "300 000 0000", consents: all }),
    ).toMatchObject({ phoneE164: "+573000000000" });
    expect(() =>
      buildRestaurantRegisterPayload({ ...base, password: "corta", consents: all }),
    ).toThrow();
  });

  it("valida la sucursal: Tocancipá, NIT, correo y teléfono, sin coordenadas por defecto", () => {
    expect(siteProblems(site)).toEqual([]);
    expect(siteProblems({ ...site, longitude: null, latitude: null })).toEqual(["location"]);
    expect(siteProblems({ ...site, longitude: -74.08, latitude: 4.6 })).toEqual(["location"]);
    expect(siteProblems({ ...site, nit: "abc", email: "x", phoneE164: "123" })).toEqual([
      "nit",
      "email",
      "phoneE164",
    ]);
    expect(insideTocancipa(-73.9132, 4.9655)).toBe(true);
    expect(normalizePhone("+57 300-000-0000")).toBe("+573000000000");
  });

  it("horario: días y horas válidas, cierre después de apertura", () => {
    expect(buildHoursSlots({ weekdays: [3, 1, 1], opens: "08:00", closes: "20:30" })).toEqual([
      { weekday: 1, opensMinute: 480, closesMinute: 1230 },
      { weekday: 3, opensMinute: 480, closesMinute: 1230 },
    ]);
    expect(buildHoursSlots({ weekdays: [7], opens: "00:00", closes: "23:59" })).toEqual([
      { weekday: 7, opensMinute: 0, closesMinute: 1439 },
    ]);
    expect(() => buildHoursSlots({ weekdays: [0], opens: "08:00", closes: "20:00" })).toThrow();
    expect(() => buildHoursSlots({ weekdays: [], opens: "08:00", closes: "20:00" })).toThrow();
    expect(() => buildHoursSlots({ weekdays: [1], opens: "20:00", closes: "08:00" })).toThrow();
  });

  it("recorre los endpoints del registro web: documentos, cuenta, sede, horario y revisión", async () => {
    const calls: Call[] = [];
    const client = new RestaurantOnboardingClient(
      origin,
      fake(
        [
          {
            status: 200,
            body: {
              documents: [
                { id: "t", kind: "TERMS", version: "1" },
                { id: "p", kind: "PRIVACY_NOTICE", version: "1" },
              ],
            },
          },
          { status: 201, body: { id: "u", token: "tok" } },
          { status: 201, body: { id: R, branchId: B, status: "DRAFT" } },
          { status: 200, body: { replaced: 1 } },
          { status: 201, body: { status: "ACTIVE" } },
          { status: 201, body: { status: "PENDING_REVIEW" } },
        ],
        calls,
      ),
    );
    const documents = restaurantRegistrationDocuments(await client.currentDocuments());
    const token = await client.register(
      buildRestaurantRegisterPayload({
        identifier: "dueno@example.invalid",
        password: "clave-de-prueba-12",
        consents: {
          termsAccepted: true,
          privacyAccepted: true,
          internationalTransmissionAccepted: true,
        },
        documents,
      }),
    );
    await expect(client.createSite(token, site)).resolves.toEqual({ restaurantId: R, branchId: B });
    await client.saveHours(token, B, { weekdays: [1], opens: "08:00", closes: "20:00" });
    await client.activateBranch(token, B);
    await client.submit(token, R);
    expect(calls.map((c) => `${c.method ?? ""} ${c.url.replace(origin, "")}`)).toEqual([
      "GET /v1/legal-documents/current",
      "POST /v1/auth/register",
      "POST /v1/restaurants",
      `PUT /v1/branches/${B}/hours`,
      `POST /v1/branches/${B}/activate`,
      `POST /v1/restaurants/${R}/submit`,
    ]);
    expect(calls[2]?.body).toMatchObject({
      nit: "900123456-7",
      phoneE164: "+573000000000",
      email: "restaurante@example.invalid",
    });
    expect(calls[2]?.auth).toBe("Bearer tok");
    expect(calls[1]?.auth).toBeUndefined();
  });

  it("traduce errores de la API sin exponer detalles", async () => {
    const kind = async (
      status: number,
      body: unknown,
      run: (c: RestaurantOnboardingClient) => Promise<unknown>,
    ) =>
      run(new RestaurantOnboardingClient(origin, fake([{ status, body }]))).then(
        () => "ok",
        (e: unknown) => (e instanceof OnboardingError ? e.kind : "other"),
      );
    const payload = buildRestaurantRegisterPayload({
      identifier: "dueno@example.invalid",
      password: "clave-de-prueba-12",
      consents: {
        termsAccepted: true,
        privacyAccepted: true,
        internationalTransmissionAccepted: true,
      },
      documents: {},
    });
    expect(await kind(409, {}, (c) => c.register(payload))).toBe("conflict");
    expect(await kind(422, { currentDocuments: [] }, (c) => c.register(payload))).toBe(
      "legal-outdated",
    );
    expect(await kind(422, { code: "OUT_OF_COVERAGE_ZONE" }, (c) => c.createSite("t", site))).toBe(
      "outside-area",
    );
    expect(await kind(422, { message: "NIT" }, (c) => c.createSite("t", site))).toBe("invalid-nit");
    expect(await kind(409, {}, (c) => c.createSite("t", site))).toBe("conflict");
    expect(await kind(403, {}, (c) => c.pendingDraft("t"))).toBe("ok");
    const http = new RestaurantOnboardingClient("http://api.domigoo.test", fake([]));
    await expect(http.currentDocuments()).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("retoma un restaurante propio en borrador", async () => {
    const client = new RestaurantOnboardingClient(
      origin,
      fake([
        {
          status: 200,
          body: {
            branches: [
              {
                id: B,
                restaurantId: R,
                restaurantStatus: "PENDING_REVIEW",
                membershipRole: "OWNER",
              },
              { id: B, restaurantId: R, restaurantStatus: "DRAFT", membershipRole: "OWNER" },
            ],
          },
        },
      ]),
    );
    await expect(client.pendingDraft("t")).resolves.toEqual({ restaurantId: R, branchId: B });
  });
});
