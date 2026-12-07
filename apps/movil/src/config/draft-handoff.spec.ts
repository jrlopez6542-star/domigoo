import { restaurantDraftHandoffUrl } from "./draft-handoff";

const ID = "6fb45a3c-0ea7-45f4-a5bd-af3023c26049";

describe("enlace de traspaso del borrador", () => {
  it("abre el borrador concreto cuando hay id válido", () => {
    expect(restaurantDraftHandoffUrl("https://10.0.2.2:18543/", ID)).toBe(
      `https://10.0.2.2:18543/restaurante/nuevo-domicilio?borrador=${ID}`,
    );
  });
  it("vuelve al portal sin id o con id inválido", () => {
    expect(restaurantDraftHandoffUrl("https://web.test")).toBe("https://web.test/restaurante");
    expect(restaurantDraftHandoffUrl("https://web.test", "64HTW2KZTSPI")).toBe(
      "https://web.test/restaurante",
    );
    expect(restaurantDraftHandoffUrl("https://web.test", "../x")).toBe(
      "https://web.test/restaurante",
    );
  });
});
