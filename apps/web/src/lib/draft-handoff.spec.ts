import { readDraftHandoff, withoutDraftHandoff } from "./draft-handoff";

const ID = "6fb45a3c-0ea7-45f4-a5bd-af3023c26049";

describe("traspaso de borrador desde la app", () => {
  it("acepta solo un UUID válido en ?borrador=", () => {
    expect(readDraftHandoff(`?borrador=${ID}`)).toBe(ID);
    expect(readDraftHandoff(`?borrador=${ID.toUpperCase()}`)).toBe(ID);
    expect(readDraftHandoff("")).toBeNull();
    expect(readDraftHandoff("?borrador=64HTW2KZTSPI")).toBeNull();
    expect(readDraftHandoff("?borrador=../orders")).toBeNull();
    expect(readDraftHandoff(`?otro=${ID}`)).toBeNull();
  });

  it("quita el parámetro y conserva el resto", () => {
    expect(
      withoutDraftHandoff(`https://x.test/restaurante/nuevo-domicilio?borrador=${ID}&a=1#h`),
    ).toBe("/restaurante/nuevo-domicilio?a=1#h");
    expect(withoutDraftHandoff(`https://x.test/restaurante/nuevo-domicilio?borrador=${ID}`)).toBe(
      "/restaurante/nuevo-domicilio",
    );
  });
});
