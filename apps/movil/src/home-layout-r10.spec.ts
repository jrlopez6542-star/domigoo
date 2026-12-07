import { homeLayout } from "./ui/layout";

describe("R10 — portada aprobada en 360, 390 y 412 dp", () => {
  it.each([360, 390, 412])(
    "las tres tarjetas y el logotipo caben a %i dp sin desborde",
    (width) => {
      const layout = homeLayout(width, 1);
      expect(layout.stack).toBe(false);
      const row = 3 * layout.cardWidth + 2 * layout.gap + 2 * layout.padding;
      expect(row).toBeLessThanOrEqual(width + 0.01);
      expect(layout.cardWidth).toBeGreaterThanOrEqual(100);
      expect(layout.logoWidth).toBeLessThanOrEqual(width - 2 * layout.padding);
      expect(layout.headingSize).toBeGreaterThanOrEqual(17);
      expect(layout.labelSize).toBeGreaterThanOrEqual(14);
      expect(layout.iconSize).toBeGreaterThanOrEqual(42);
    },
  );

  it("apila tarjetas con texto ampliado y conserva altura táctil", () => {
    const layout = homeLayout(390, 1.4);
    expect(layout.stack).toBe(true);
    expect(layout.cardHeight).toBe(116);
    expect(layout.cardWidth).toBeCloseTo(390 - 2 * layout.padding);
  });

  it("tabletas: el logotipo no pasa de 340 y el relleno vuelve a 16", () => {
    const layout = homeLayout(768, 1);
    expect(layout.logoWidth).toBe(340);
    expect(layout.padding).toBe(16);
  });
});
