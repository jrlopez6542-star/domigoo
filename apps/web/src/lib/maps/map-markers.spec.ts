import { contrastRatio, mapMarkerStyle, MAP_MARKER_STYLES, pinSvg } from "./map-markers";

describe("marcadores del mapa de seguimiento", () => {
  it("domiciliario y entrega se distinguen por forma y color", () => {
    const courier = mapMarkerStyle("courier");
    const destination = mapMarkerStyle("destination");
    expect(courier.shape).not.toBe(destination.shape);
    expect(courier.color).not.toBe(destination.color);
    expect(courier.legend).toContain("Domiciliario");
    expect(destination.legend).toBe("Punto de entrega");
  });

  it("sin tipo se conserva el marcador anterior (punto oscuro)", () => {
    expect(mapMarkerStyle(undefined)).toEqual(MAP_MARKER_STYLES.default);
  });

  it("contraste ≥ 3:1 de cada marcador contra fondos claros y oscuros del mapa y de su aro", () => {
    const lightMap = "#f2efe9";
    const darkBackground = "#1e1b2e";
    for (const style of [MAP_MARKER_STYLES.courier, MAP_MARKER_STYLES.destination]) {
      expect(contrastRatio(style.color, lightMap)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(style.outline, darkBackground)).toBeGreaterThanOrEqual(3);
      expect(contrastRatio(style.color, style.outline)).toBeGreaterThanOrEqual(3);
    }
  });

  it("el pin es decorativo (la etiqueta accesible va en el elemento del marcador)", () => {
    const svg = pinSvg(MAP_MARKER_STYLES.destination);
    expect(svg).toContain('aria-hidden="true"');
    expect(svg).toContain("#0f766e");
  });
});
