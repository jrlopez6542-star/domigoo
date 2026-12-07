import {
  copInteger,
  DraftError,
  readDraftBranches,
  RestaurantDraftsClient,
} from "./restaurant-drafts";

const origin = "https://api.domigoo.test";
const branchId = "11111111-1111-4111-8111-111111111111";
const orderId = "22222222-2222-4222-8222-222222222222";

type Call = { url: string; init?: { method?: string; body?: unknown; headers?: unknown } };

function fakeFetch(status: number, body: unknown, calls: Call[] = []) {
  return (url: string, init?: Call["init"]) => {
    calls.push({ url, ...(init ? { init } : {}) });
    return Promise.resolve({
      ok: status >= 200 && status < 300,
      status,
      json: () => Promise.resolve(body),
    });
  };
}

const branch = (overrides: Record<string, unknown> = {}) => ({
  id: branchId,
  name: "Centro",
  establishmentName: "Asadero de prueba",
  status: "ACTIVE",
  restaurantStatus: "ACTIVE",
  membershipRole: "OPERATOR",
  addressLine: "no se usa",
  ...overrides,
});

describe("restaurant-drafts: borrador nativo con los endpoints del portal web", () => {
  it("copInteger acepta solo pesos enteros sin separadores", () => {
    expect(copInteger(" 25000 ")).toBe(25000);
    expect(copInteger("0")).toBe(0);
    for (const bad of ["", "25.000", "25,000", "-1", "1e5", "$100", "99999999999"]) {
      expect(copInteger(bad)).toBeNull();
    }
  });

  it("solo ofrece sucursales activas de restaurantes activos y no expone direcciones", () => {
    const list = readDraftBranches({
      branches: [
        branch(),
        branch({ id: "33333333-3333-4333-8333-333333333333", status: "DRAFT" }),
        branch({ id: "44444444-4444-4444-8444-444444444444", restaurantStatus: "PENDING_REVIEW" }),
        branch({ id: "no-uuid" }),
      ],
    });
    expect(list).toEqual([{ id: branchId, label: "Asadero de prueba · Centro" }]);
    expect(() => readDraftBranches({})).toThrow(DraftError);
  });

  it("crea el borrador con POST /v1/orders y la sesión del restaurante", async () => {
    const calls: Call[] = [];
    const client = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve("token-prueba"),
      fakeFetch(201, { id: orderId, status: "DRAFT", referenceCode: "DG-ABC123" }, calls),
    );
    await expect(
      client.create({
        branchId,
        foodAmountCop: 30000,
        deliveryFeeCop: 6000,
        paymentMethod: "CASH",
      }),
    ).resolves.toEqual({ id: orderId, referenceCode: "DG-ABC123" });
    expect(calls[0]?.url).toBe(origin + "/v1/orders");
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      branchId,
      foodAmountCop: 30000,
      deliveryFeeCop: 6000,
      paymentMethod: "CASH",
    });
  });

  it("clasifica errores sin reintentar a ciegas", async () => {
    const input = {
      branchId,
      foodAmountCop: 1,
      deliveryFeeCop: 1,
      paymentMethod: "TRANSFER" as const,
    };
    const kind = async (status: number, body: unknown = {}) =>
      new RestaurantDraftsClient(origin, () => Promise.resolve("t"), fakeFetch(status, body))
        .create(input)
        .then(
          () => "ok",
          (e: unknown) => (e instanceof DraftError ? e.kind : "other"),
        );
    expect(await kind(404)).toBe("access");
    expect(await kind(422)).toBe("invalid");
    expect(await kind(500)).toBe("unknown-result");
    expect(await kind(201, { id: orderId, status: "SEEKING_COURIER" })).toBe("unknown-result");
    const failing = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve("t"),
      () => Promise.reject(new Error("red")),
    );
    await expect(failing.create(input)).rejects.toMatchObject({ kind: "unknown-result" });
  });

  it("no envía nada sin sesión, a orígenes http o con datos inválidos", async () => {
    const calls: Call[] = [];
    const input = { branchId, foodAmountCop: 1, deliveryFeeCop: 1, paymentMethod: "CASH" as const };
    const noSession = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve(null),
      fakeFetch(201, {}, calls),
    );
    await expect(noSession.create(input)).rejects.toMatchObject({ kind: "access" });
    const http = new RestaurantDraftsClient(
      "http://api.domigoo.test",
      () => Promise.resolve("t"),
      fakeFetch(201, {}, calls),
    );
    await expect(http.create(input)).rejects.toMatchObject({ kind: "unavailable" });
    const ok = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve("t"),
      fakeFetch(201, {}, calls),
    );
    await expect(ok.create({ ...input, foodAmountCop: -5 })).rejects.toMatchObject({
      kind: "invalid",
    });
    await expect(
      ok.create({ ...input, paymentMethod: "NEQUI" as unknown as "CASH" }),
    ).rejects.toMatchObject({ kind: "invalid" });
    expect(calls).toHaveLength(0);
  });

  it("lee sucursales de GET /v1/branches/mine y descarta respuestas de otra sesión", async () => {
    const calls: Call[] = [];
    let token = "a";
    const client = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve(token),
      (url, init) => {
        token = "b";
        return fakeFetch(200, { branches: [branch()] }, calls)(url, init);
      },
    );
    await expect(client.branches()).rejects.toMatchObject({ kind: "access" });
    expect(calls[0]?.url).toBe(origin + "/v1/branches/mine");
    token = "a";
    const stable = new RestaurantDraftsClient(
      origin,
      () => Promise.resolve("a"),
      fakeFetch(200, { branches: [branch()] }),
    );
    await expect(stable.branches()).resolves.toHaveLength(1);
  });
});
