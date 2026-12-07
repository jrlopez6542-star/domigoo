/**
 * Aspecto de los marcadores del mapa. En el seguimiento público el domiciliario y el punto de
 * entrega deben distinguirse por forma y color (no solo por color): círculo índigo con punto
 * blanco para el domiciliario y pin (gota) turquesa con aro blanco para la entrega.
 */
export type MapMarkerKind = "default" | "courier" | "destination";

export type MapMarkerStyle = {
  kind: MapMarkerKind;
  shape: "dot" | "circle" | "pin";
  /** Color principal del marcador. */
  color: string;
  /** Borde/halo que lo separa del fondo del mapa. */
  outline: string;
  /** Nombre corto para la leyenda. */
  legend: string;
};

export const MAP_MARKER_STYLES: Record<MapMarkerKind, MapMarkerStyle> = {
  default: {
    kind: "default",
    shape: "dot",
    color: "#29243e",
    outline: "#ffffff",
    legend: "",
  },
  courier: {
    kind: "courier",
    shape: "circle",
    color: "#29243e",
    outline: "#ffffff",
    legend: "Domiciliario (ubicación aproximada)",
  },
  destination: {
    kind: "destination",
    shape: "pin",
    color: "#0f766e",
    outline: "#ffffff",
    legend: "Punto de entrega",
  },
};

export function mapMarkerStyle(kind: MapMarkerKind | undefined): MapMarkerStyle {
  return MAP_MARKER_STYLES[kind ?? "default"];
}

/** Pin en forma de gota (SVG) con aro blanco y centro blanco; 28×36 px, punta en el punto. */
export function pinSvg(style: MapMarkerStyle): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="28" height="36" viewBox="0 0 28 36" aria-hidden="true" focusable="false">` +
    `<path d="M14 35C14 35 26 21.5 26 13.5A12 12 0 0 0 2 13.5C2 21.5 14 35 14 35Z" fill="${style.color}" stroke="${style.outline}" stroke-width="2.5" stroke-linejoin="round"/>` +
    `<circle cx="14" cy="13.5" r="5" fill="${style.outline}"/>` +
    `</svg>`
  );
}

/** Relación de contraste WCAG entre dos colores #rrggbb. */
export function contrastRatio(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bch] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bch;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}
