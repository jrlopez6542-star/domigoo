"use client";

import dynamic from "next/dynamic";
import { useState } from "react";
import { makeTileSource } from "@/lib/maps/tile-source";
import type { MapMarkerKind } from "@/lib/maps/map-markers";
import { parseManualPoint, type MapPoint } from "@/lib/maps/tocancipa";

const LiveMap = dynamic(() => import("./domigoo-map-live"), {
  ssr: false,
  loading: () => <p role="status">Cargando mapa…</p>,
});

export type DomigooMapProps = {
  center: MapPoint;
  zoom: number;
  markers: ReadonlyArray<{ id: string; point: MapPoint; label: string; kind?: MapMarkerKind }>;
  pin?: MapPoint;
  /** Geometría de una ruta por calles calculada por OSRM. Nunca se traza una línea recta. */
  route?: ReadonlyArray<MapPoint>;
  onPinChange?: (point: MapPoint) => void;
  interactive: boolean;
  allowZoom?: boolean;
  height?: number;
  fallback?: "default" | "external";
};

export function DomigooMap(props: DomigooMapProps) {
  const source = makeTileSource(process.env["NEXT_PUBLIC_MAP_TILES_URL"]);
  const [error, setError] = useState(false);
  const [lat, setLat] = useState(String((props.pin ?? props.center).lat));
  const [lng, setLng] = useState(String((props.pin ?? props.center).lng));
  const [manualMessage, setManualMessage] = useState("");

  if (source !== null && !error) {
    return (
      <LiveMap
        {...props}
        source={source}
        onUnavailable={() => {
          setError(true);
        }}
      />
    );
  }

  return (
    <section className="dg-alert dg-alert--info dg-stack" aria-label="Mapa de Tocancipá">
      <p role="status">
        {props.fallback !== "external" && props.interactive && props.onPinChange
          ? "Mapa no disponible. Escribe la dirección y ubica el punto con las coordenadas."
          : "Mapa no disponible por ahora."}
      </p>
      {props.fallback !== "external" && props.interactive && props.onPinChange ? (
        <>
          <div className="dg-grid-2">
            <label className="dg-field">
              Latitud
              <input
                className="dg-input"
                inputMode="decimal"
                value={lat}
                onChange={(event) => {
                  setLat(event.target.value);
                  setManualMessage("");
                }}
              />
            </label>
            <label className="dg-field">
              Longitud
              <input
                className="dg-input"
                inputMode="decimal"
                value={lng}
                onChange={(event) => {
                  setLng(event.target.value);
                  setManualMessage("");
                }}
              />
            </label>
          </div>
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            onClick={() => {
              const point = parseManualPoint(lat, lng);
              if (point === null) {
                setManualMessage("Ingresa coordenadas válidas de la zona de Tocancipá.");
                return;
              }
              props.onPinChange?.(point);
              setManualMessage("Punto ubicado.");
            }}
          >
            Ubicar el punto
          </button>
          {manualMessage ? <p role="status">{manualMessage}</p> : null}
        </>
      ) : null}
    </section>
  );
}
