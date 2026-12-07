"use client";

import "maplibre-gl/dist/maplibre-gl.css";
import { addProtocol, Map as MapLibreMap, Marker, setWorkerUrl } from "maplibre-gl";
import { PMTiles, Protocol } from "pmtiles";
import { createArchiveSource } from "@/lib/maps/pmtiles-source";
import { useEffect, useRef } from "react";
import { ZoomIn, ZoomOut } from "lucide-react";
import { isTileRequestAllowed, type TileSource } from "@/lib/maps/tile-source";
import { tocancipaStyle } from "@/lib/maps/tocancipa-style";
import { clampToBounds, isInsideBounds, TOCANCIPA_BOUNDS } from "@/lib/maps/tocancipa";
import type { DomigooMapProps } from "./domigoo-map";
import { mapMarkerStyle, pinSvg } from "@/lib/maps/map-markers";

let pmtilesProtocol: Protocol | undefined;

function registerPmtiles(source: TileSource): void {
  if (pmtilesProtocol === undefined) {
    setWorkerUrl(new URL("maplibre-gl/dist/maplibre-gl-worker.mjs", import.meta.url).toString());
    const protocol = new Protocol();
    addProtocol("pmtiles", protocol.tile);
    pmtilesProtocol = protocol;
  }
  if (!pmtilesProtocol.get(source.url)) {
    pmtilesProtocol.add(new PMTiles(createArchiveSource(source)));
  }
}

export default function DomigooMapLive({
  center,
  zoom,
  pin,
  route,
  markers,
  onPinChange,
  interactive,
  allowZoom = false,
  height = 260,
  source,
  onUnavailable,
}: DomigooMapProps & { source: TileSource; onUnavailable: () => void }) {
  const container = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const onPinChangeRef = useRef(onPinChange);
  const onUnavailableRef = useRef(onUnavailable);
  const centerRef = useRef(center);
  const zoomRef = useRef(zoom);
  const { origin, url, protocolUrl } = source;

  useEffect(() => {
    onPinChangeRef.current = onPinChange;
    onUnavailableRef.current = onUnavailable;
    centerRef.current = center;
    zoomRef.current = zoom;
  }, [onPinChange, onUnavailable, center, zoom]);

  useEffect(() => {
    if (!container.current) return;
    let map: MapLibreMap;
    try {
      const initial = clampToBounds(centerRef.current);
      const sourceConfig = { origin, url, protocolUrl };
      registerPmtiles(sourceConfig);
      map = new MapLibreMap({
        container: container.current,
        style: tocancipaStyle(sourceConfig),
        center: [initial.lng, initial.lat],
        zoom: zoomRef.current,
        maxBounds: [...TOCANCIPA_BOUNDS],
        interactive,
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        transformRequest: (requested) => {
          if (!isTileRequestAllowed(requested, sourceConfig)) {
            throw new Error("El origen del mapa no está configurado para DOMIGOO.");
          }
          return { url: requested };
        },
      });
    } catch {
      onUnavailableRef.current();
      return;
    }
    mapRef.current = map;
    map.getCanvas().setAttribute("aria-label", "Mapa de Tocancipá");
    map.getCanvas().setAttribute("tabindex", interactive ? "0" : "-1");
    map.on("error", () => {
      onUnavailableRef.current();
    });
    if (interactive) {
      map.on("click", (event) => {
        const point = { lng: event.lngLat.lng, lat: event.lngLat.lat };
        if (isInsideBounds(point)) onPinChangeRef.current?.(point);
      });
    }
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [interactive, origin, url, protocolUrl]);

  useEffect(() => {
    const clamped = clampToBounds(center);
    mapRef.current?.jumpTo({ center: [clamped.lng, clamped.lat], zoom });
  }, [center.lat, center.lng, zoom, center]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const coordinates = (route ?? []).map((point) => [point.lng, point.lat]);
    const draw = () => {
      const data = {
        type: "Feature" as const,
        properties: {},
        geometry: { type: "LineString" as const, coordinates },
      };
      const existing = map.getSource("dg-route");
      if (existing && "setData" in existing) {
        (existing as { setData: (value: typeof data) => void }).setData(data);
        return;
      }
      if (coordinates.length < 2) return;
      map.addSource("dg-route", { type: "geojson", data });
      map.addLayer({
        id: "dg-route-casing",
        type: "line",
        source: "dg-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#ffffff", "line-width": 7 },
      });
      map.addLayer({
        id: "dg-route-line",
        type: "line",
        source: "dg-route",
        layout: { "line-cap": "round", "line-join": "round" },
        paint: { "line-color": "#29243e", "line-width": 4 },
      });
    };
    if (map.isStyleLoaded()) draw();
    else map.once("load", draw);
    return () => {
      map.off("load", draw);
    };
  }, [route, origin, url, protocolUrl]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const instances: Marker[] = [];
    for (const marker of markers) {
      if (!isInsideBounds(marker.point)) continue;
      const element = document.createElement("span");
      const style = mapMarkerStyle(marker.kind);
      element.dataset["markerKind"] = style.kind;
      if (style.shape === "pin") {
        element.innerHTML = pinSvg(style);
        element.style.display = "block";
        element.style.lineHeight = "0";
        element.style.filter = "drop-shadow(0 1px 2px rgba(0, 0, 0, 0.35))";
      } else if (style.shape === "circle") {
        element.style.display = "block";
        element.style.width = "22px";
        element.style.height = "22px";
        element.style.borderRadius = "50%";
        element.style.background = style.color;
        element.style.border = `3px solid ${style.outline}`;
        element.style.boxShadow = "0 0 0 1px rgba(41, 36, 62, 0.6), 0 1px 3px rgba(0, 0, 0, 0.35)";
      } else {
        element.textContent = "●";
        element.style.color = "#29243e";
        element.style.textShadow = "0 0 3px white";
        element.style.fontSize = "25px";
      }
      element.setAttribute("role", "img");
      element.setAttribute("aria-label", marker.label);
      instances.push(
        new Marker({ element, anchor: style.shape === "pin" ? "bottom" : "center" })
          .setLngLat([marker.point.lng, marker.point.lat])
          .addTo(map),
      );
    }
    if (pin && isInsideBounds(pin)) {
      const selected = new Marker({
        draggable: interactive && Boolean(onPinChange),
        color: "#29243e",
      })
        .setLngLat([pin.lng, pin.lat])
        .addTo(map);
      selected.getElement().setAttribute("aria-label", "Punto seleccionado");
      selected.on("dragend", () => {
        const { lng, lat } = selected.getLngLat();
        const adjusted = clampToBounds({ lng, lat });
        selected.setLngLat([adjusted.lng, adjusted.lat]);
        onPinChangeRef.current?.(adjusted);
      });
      instances.push(selected);
    }
    return () => {
      for (const instance of instances) instance.remove();
    };
  }, [interactive, markers, onPinChange, origin, pin, protocolUrl, url]);

  return (
    <section className="dg-stack" aria-label="Mapa de Tocancipá">
      <div
        ref={container}
        style={{
          width: "100%",
          height,
          minWidth: 0,
          overflow: "hidden",
          borderRadius: "var(--dg-radius-sm)",
        }}
      />
      {interactive || allowZoom ? (
        <div className="dg-btn-row">
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            aria-label="Acercar mapa"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => {
              mapRef.current?.zoomIn({ duration: 0 });
            }}
          >
            <ZoomIn aria-hidden="true" size={20} />
          </button>
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            aria-label="Alejar mapa"
            style={{ minWidth: 44, minHeight: 44 }}
            onClick={() => {
              mapRef.current?.zoomOut({ duration: 0 });
            }}
          >
            <ZoomOut aria-hidden="true" size={20} />
          </button>
          {onPinChange ? (
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              style={{ minHeight: 44 }}
              onClick={() => {
                const point = mapRef.current?.getCenter();
                if (point) onPinChange(clampToBounds(point));
              }}
            >
              Usar el centro del mapa
            </button>
          ) : null}
        </div>
      ) : null}
      <small>© OpenStreetMap contributors · Protomaps</small>
    </section>
  );
}
