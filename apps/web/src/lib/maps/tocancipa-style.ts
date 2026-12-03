import type { StyleSpecification } from "maplibre-gl";
import type { TileSource } from "./tile-source";

export function tocancipaStyle(source: TileSource): StyleSpecification {
  return {
    version: 8,
    sources: { tocancipa: { type: "vector", url: source.protocolUrl } },
    layers: [
      { id: "base", type: "background", paint: { "background-color": "#f7f4ec" } },
      {
        id: "parques",
        type: "fill",
        source: "tocancipa",
        "source-layer": "landuse",
        filter: ["==", ["get", "kind"], "park"],
        paint: { "fill-color": "#c9dfbc" },
      },
      {
        id: "agua",
        type: "fill",
        source: "tocancipa",
        "source-layer": "water",
        paint: { "fill-color": "#a9cdda" },
      },
      {
        id: "vias-borde",
        type: "line",
        source: "tocancipa",
        "source-layer": "roads",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ada9a1",
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 16, 5],
        },
      },
      {
        id: "vias",
        type: "line",
        source: "tocancipa",
        "source-layer": "roads",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-width": ["interpolate", ["linear"], ["zoom"], 10, 0.5, 16, 3.5],
        },
      },
    ],
  };
}
