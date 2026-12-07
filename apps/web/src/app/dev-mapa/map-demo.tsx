"use client";

import { useState } from "react";
import { DomigooMap } from "@/components/domigoo-map";
import { TOCANCIPA_CENTER, type MapPoint } from "@/lib/maps/tocancipa";

export function MapDemo() {
  const [pin, setPin] = useState<MapPoint>(TOCANCIPA_CENTER);
  return (
    <main
      className="dg-stack"
      style={{ width: "min(100%, 52rem)", margin: "auto", padding: "12px" }}
    >
      <h1>Mapa de prueba de Tocancipá</h1>
      <DomigooMap
        center={TOCANCIPA_CENTER}
        zoom={13}
        markers={[]}
        pin={pin}
        onPinChange={setPin}
        interactive
      />
      <p aria-live="polite">
        Punto de prueba: {pin.lat}, {pin.lng}
      </p>
    </main>
  );
}
