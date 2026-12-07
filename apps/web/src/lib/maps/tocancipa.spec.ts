import { createArchiveSource } from "./pmtiles-source";
import { isTileRequestAllowed, makeTileSource } from "./tile-source";
import {
  clampToBounds,
  isInsideBounds,
  parseManualPoint,
  TOCANCIPA_BOUNDS,
  TOCANCIPA_CENTER,
} from "./tocancipa";

describe("mapa local de Tocancipá", () => {
  it("contiene el centro y los bordes, y acota coordenadas externas", () => {
    const [west, south, east, north] = TOCANCIPA_BOUNDS;
    expect(isInsideBounds(TOCANCIPA_CENTER)).toBe(true);
    expect(isInsideBounds({ lat: south, lng: west })).toBe(true);
    expect(isInsideBounds({ lat: 0, lng: 0 })).toBe(false);
    expect(clampToBounds({ lat: north + 1, lng: east + 1 })).toEqual({ lat: north, lng: east });
    expect(clampToBounds({ lat: Number.NaN, lng: Number.NaN })).toEqual(TOCANCIPA_CENTER);
  });

  it("acepta coordenadas manuales con coma, sin ajustar silenciosamente las que están fuera", () => {
    expect(parseManualPoint("4,9701", "-73,9180")).toEqual(TOCANCIPA_CENTER);
    expect(parseManualPoint("", "-73.9180")).toBeNull();
    expect(parseManualPoint("5", "-70")).toBeNull();
  });

  it("acepta un único archivo HTTPS y rechaza recursos ajenos al archivo configurado", () => {
    const source = makeTileSource("https://maps.example.invalid/tocancipa.pmtiles");
    expect(source?.protocolUrl).toBe("pmtiles://https://maps.example.invalid/tocancipa.pmtiles");
    if (!source) throw new Error("fixture de teselas inválida");
    expect(isTileRequestAllowed(`${source.protocolUrl}/12/1206/1991`, source)).toBe(true);
    expect(isTileRequestAllowed(`${source.protocolUrl}.otro`, source)).toBe(false);
    expect(isTileRequestAllowed("https://ajeno.example.invalid/archivo", source)).toBe(false);
    expect(makeTileSource(undefined)).toBeNull();
    expect(makeTileSource("http://maps.example.invalid/tocancipa.pmtiles")).toBeNull();
    expect(makeTileSource("https://maps.example.invalid/tocancipa.pmtiles?token=x")).toBeNull();
  });
});

describe("archivo de mapas propio", () => {
  it("obtiene solo el rango solicitado, sin cookies ni redirecciones", async () => {
    const source = makeTileSource("https://mapas.example.invalid/tocancipa.pmtiles");
    if (!source) throw new Error("fixture de teselas inválida");
    const initCalls: Array<RequestInit | undefined> = [];
    const reader = createArchiveSource(source, (_request, init) => {
      initCalls.push(init);
      return Promise.resolve(
        new Response(new Uint8Array([1, 2, 3]), {
          status: 206,
          headers: { "Content-Range": "bytes 0-2/9", ETag: '"test"' },
        }),
      );
    });
    const range = await reader.getBytes(0, 3);
    expect(initCalls).toEqual([
      { credentials: "omit", redirect: "error", headers: { Range: "bytes=0-2" } },
    ]);
    expect(Array.from(new Uint8Array(range.data))).toEqual([1, 2, 3]);
  });
});

it("usa el origen propio para validar los rangos de Blob sin enviar credenciales al almacén", async () => {
  const source = makeTileSource(
    "https://store-example.public.blob.vercel-storage.com/tocancipa.pmtiles",
  );
  if (!source) throw new Error("fixture de teselas inválida");
  let requested: RequestInfo | URL | undefined;
  let options: RequestInit | undefined;
  const archive = createArchiveSource(source, (target, init) => {
    requested = target;
    options = init;
    return Promise.resolve(
      new Response(new Uint8Array([1, 2]), {
        status: 206,
        headers: { "Content-Range": "bytes 1-2/9" },
      }),
    );
  });
  await archive.getBytes(1, 2);
  expect(requested).toBe("/api/mapa/tocancipa.pmtiles");
  expect(options).toEqual({
    credentials: "same-origin",
    redirect: "error",
    headers: { Range: "bytes=1-2" },
  });
});
