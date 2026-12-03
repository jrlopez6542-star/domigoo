"use client";

import { useEffect, useState } from "react";
import { callProxy } from "@/lib/api-client";
import { courierVehicleTypeLabel, type CourierVehicleType } from "@/lib/courier-onboarding";

export type RestaurantCourier = { displayName: string; vehicleType: CourierVehicleType };
type Candidate = RestaurantCourier & { courierId: string; distanceBucketMeters: number };
type CandidateStatus = { candidates: Candidate[] } | "loading" | "error";
const vehicleIcons = { MOTORCYCLE: "🏍", BICYCLE: "🚲", ELECTRIC: "⚡" };
const distanceFormat = new Intl.NumberFormat("es-CO", { maximumFractionDigits: 1 });

export function RestaurantCourierPicker({
  branchId,
  value,
  onChange,
  onOpen,
}: {
  branchId: string;
  value: string;
  onChange: (id: string) => void;
  onOpen: () => void;
}) {
  const [status, setStatus] = useState<CandidateStatus>("loading");
  const [search, setSearch] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    void callProxy<Candidate[]>(`branches/${encodeURIComponent(branchId)}/couriers`, "GET")
      .then((candidates) => {
        if (current) setStatus({ candidates });
      })
      .catch(() => {
        if (current) setStatus("error");
      });
    return () => {
      current = false;
    };
  }, [branchId, attempt]);

  if (status === "loading") return <p role="status">Buscando domiciliarios disponibles…</p>;
  if (status === "error") {
    return (
      <div className="dg-stack">
        <p role="alert">No pudimos consultar los domiciliarios disponibles.</p>
        <button
          type="button"
          className="dg-btn dg-btn--secondary"
          onClick={() => {
            setStatus("loading");
            setAttempt((previous) => previous + 1);
          }}
        >
          Reintentar
        </button>
      </div>
    );
  }
  if (status.candidates.length === 0) {
    return (
      <div className="dg-stack">
        <p role="status">
          No hay domiciliarios disponibles cerca ahora. Puedes publicar para todos.
        </p>
        <button type="button" className="dg-btn dg-btn--secondary" onClick={onOpen}>
          Publicar para todos
        </button>
      </div>
    );
  }

  const query = search.trim().toLocaleLowerCase("es-CO");
  const selected = status.candidates.find((item) => item.courierId === value);
  const matching = status.candidates.filter((item) =>
    item.displayName.toLocaleLowerCase("es-CO").includes(query),
  );
  const options = selected && !matching.includes(selected) ? [selected, ...matching] : matching;

  return (
    <div className="dg-stack" style={{ minWidth: 0 }}>
      <label className="dg-field">
        <span>Buscar por nombre</span>
        <input
          className="dg-input"
          type="search"
          value={search}
          onChange={(event) => {
            setSearch(event.target.value);
          }}
        />
      </label>
      {matching.length === 0 ? (
        <p role="status">Ningún domiciliario coincide con tu búsqueda.</p>
      ) : null}
      <label className="dg-field">
        <span>Domiciliario de confianza</span>
        <select
          className="dg-select"
          value={selected?.courierId ?? ""}
          onChange={(event) => {
            onChange(event.target.value);
          }}
          required
        >
          <option value="">Selecciona un domiciliario</option>
          {options.map((item) => (
            <option key={item.courierId} value={item.courierId}>
              {item.displayName} · {vehicleIcons[item.vehicleType]}{" "}
              {courierVehicleTypeLabel(item.vehicleType)} · ≈{" "}
              {distanceFormat.format(item.distanceBucketMeters / 1000)} km
            </option>
          ))}
        </select>
      </label>
      {selected && selected.vehicleType !== "MOTORCYCLE" ? (
        <p role="status" className="dg-muted">
          Va en bicicleta/vehículo eléctrico: radio de entrega más corto.
        </p>
      ) : null}
    </div>
  );
}
