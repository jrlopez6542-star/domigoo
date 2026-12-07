import {
  customerMilestoneIndex,
  makePublicCustomerApi,
  parsePublicCustomerTracking,
  parsePublicRestaurants,
  parsePublicTrackingToken,
} from "./public-customer";

const web = "https://domigoo.example";
const time = Date.parse("2026-12-05T00:00:00Z");
const preview = {
  referenceCode: "FICTICIO-1",
  restaurantName: "Restaurante ficticio",
  status: "PICKED_UP",
  courierFirstName: "Ana Apellido Interno",
  plate: "NO_MOSTRAR",
  courierPhone: "NO_MOSTRAR",
  courierPhoto: "NO_MOSTRAR",
  customerAddress: "NO_MOSTRAR",
  deliveryPin: "042055",
  locationState: "LIVE",
  cancelReasonCode: null,
  courierLocation: {
    latitude: 4.1234,
    longitude: -73.1234,
    state: "LIVE",
    recordedAt: "2026-12-04T23:59:00Z",
  },
  events: [
    { toStatus: "ACCEPTED", createdAt: "2026-12-04T23:50:00Z", reasonInternal: "NO_MOSTRAR" },
  ],
};

describe("cliente nativo, contrato público", () => {
  it("solo extrae códigos y enlaces exactos del origen configurado", () => {
    expect(parsePublicTrackingToken(" abc_123 ", null)).toBe("abc_123");
    expect(parsePublicTrackingToken(web + "/tracking/abc%5f123/", web)).toBe("abc_123");
    for (const v of [
      "https://otro.example/tracking/abc",
      web + "/tracking/a%2Fb",
      web + "/tracking/abc?take=1",
      web + "/tracking/abc#extra",
      "https://evil@" + web.slice(8) + "/tracking/abc",
      "javascript:alert(1)",
      web + "/TRACKING/abc",
      "a".repeat(129),
    ])
      expect(parsePublicTrackingToken(v, web)).toBeNull();
  });
  it("filtra el directorio a datos autorizados y valida el destino contra el teléfono colombiano", () => {
    const data = parsePublicRestaurants({
      total: 3,
      offset: 0,
      limit: 2,
      items: [
        {
          tradeName: "CASO FICTICIO",
          branchName: "Principal",
          whatsapp: "+573000000000",
          neighborhood: "Barrio",
          address: "NO_MOSTRAR",
          phone: "NO_MOSTRAR",
        },
        {
          tradeName: "Caso descartado",
          branchName: "Norte",
          whatsapp: "https://arbitrario.example",
        },
      ],
    });
    expect(data).toEqual({
      items: [
        {
          name: "CASO FICTICIO",
          branch: "Principal",
          neighborhood: "Barrio",
          whatsappUrl: "https://wa.me/573000000000",
        },
      ],
      nextOffset: 2,
    });
    expect(() => parsePublicRestaurants({ items: [] })).toThrow();
  });
  it("solo expone primer nombre y el estado GPS, nunca metadatos privados o coordenadas", () => {
    const parsed = parsePublicCustomerTracking(preview, time);
    expect(parsed.firstName).toBe("Ana");
    expect(parsed.deliveryPin).toBe("042055");
    expect(parsed.location).toBe("LIVE");
    expect(JSON.stringify(parsed)).not.toContain("NO_MOSTRAR");
    expect(JSON.stringify(parsed)).not.toContain("4.1234");
    expect(JSON.stringify(parsed)).not.toContain("Apellido Interno");
  });
  it("oculta PIN y estado de ubicación fuera de la ventana o cuando se revoca/vence", () => {
    expect(parsePublicCustomerTracking({ ...preview, status: "DELIVERED" }, time)).toMatchObject({
      deliveryPin: null,
      location: null,
    });
    expect(
      parsePublicCustomerTracking({ ...preview, cancelReasonCode: "COURIER_UNAVAILABLE" }, time),
    ).toMatchObject({ firstName: null, deliveryPin: null, location: null });
    expect(
      parsePublicCustomerTracking(
        { ...preview, courierLocation: null, locationState: "UNAVAILABLE" },
        time,
      ).location,
    ).toBeNull();
    expect(parsePublicCustomerTracking(preview, time + 900001).location).toBeNull();
    expect(parsePublicCustomerTracking(preview, time + 300000).location).toBe("STALE");
    expect(customerMilestoneIndex("CANCELLED_ADMIN")).toBeNull();
    expect(customerMilestoneIndex("DELIVERED")).toBe(4);
  });
  it("solo permite claro HTTP en el transporte de laboratorio USB local resuelto", () => {
    expect(() => makePublicCustomerApi("http://127.0.0.1:18101")).not.toThrow();
    expect(() => makePublicCustomerApi("http://127.0.0.1:18102")).toThrow();
    expect(() => makePublicCustomerApi("http://api.ejemplo.test")).toThrow();
    expect(() => makePublicCustomerApi("http://127.0.0.2:18101")).toThrow();
    expect(
      parsePublicTrackingToken("http://127.0.0.1:18102/tracking/test", "http://127.0.0.1:18102"),
    ).toBe("test");
  });
  it("solo consulta endpoints reales GET, sin sesión, sin redirect ni almacenamiento", async () => {
    const routes: string[] = [];
    const send: typeof fetch = (url, init) => {
      const target = url instanceof Request ? url.url : url.toString();
      routes.push(target);
      expect(init).toMatchObject({
        method: "GET",
        cache: "no-store",
        redirect: "error",
        headers: { Accept: "application/json" },
      });
      if (target.includes("/tracking/"))
        return Promise.resolve(new Response(null, { status: 404 }));
      return Promise.resolve(Response.json({ items: [], offset: 0, total: 0, limit: 20 }));
    };
    const api = makePublicCustomerApi("https://api.domigoo.example", send);
    await expect(api.list("alitas & cafe")).resolves.toEqual({ items: [], nextOffset: null });
    await expect(api.track("token_test")).rejects.toMatchObject({ code: "not-found" });
    await expect(api.track("../invalid")).rejects.toMatchObject({ code: "invalid" });
    expect(routes).toEqual([
      "https://api.domigoo.example/v1/public/restaurants?limit=20&offset=0&q=alitas%20%26%20cafe",
      "https://api.domigoo.example/v1/tracking/token_test",
    ]);
  });
});
