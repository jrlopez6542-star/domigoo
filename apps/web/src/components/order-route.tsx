"use client";

import { useEffect, useMemo, useState } from "react";
import { DomigooMap } from "./domigoo-map";
import {
  courierRouteText,
  PUBLIC_ETA_STATUSES,
  publicEtaText,
  readCourierRoute,
  readPublicEta,
  readRestaurantEta,
  restaurantEtaText,
  ROUTE_ACTIVE_STATUSES,
} from "@/lib/maps/route-view";
import { TOCANCIPA_CENTER } from "@/lib/maps/tocancipa";
import type { LiveTrackingState } from "@/lib/maps/live-tracking";
import { LiveCourierMap } from "./live-courier-map";

const POLL_MS = 30_000;

/** Consulta JSON cada 30 s mientras la pestaña está visible. undefined = cargando, null = error. */
function usePolledJson(url: string | null): unknown {
  const [value, setValue] = useState<unknown>(undefined);
  useEffect(() => {
    setValue(undefined);
    if (url === null) return;
    const life = { stopped: false };
    const running = () => !life.stopped;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let inFlight: AbortController | undefined;
    async function load() {
      timer = undefined;
      if (life.stopped || inFlight || document.visibilityState !== "visible") return;
      const request = new AbortController();
      inFlight = request;
      const deadline = setTimeout(() => {
        request.abort("deadline");
      }, 8_000);
      try {
        const response = await fetch(url as string, {
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: request.signal,
        });
        const body: unknown = response.ok ? await response.json() : null;
        if (running()) setValue(body);
      } catch {
        if (running()) setValue(null);
      } finally {
        clearTimeout(deadline);
        inFlight = undefined;
        if (running()) {
          timer = setTimeout(() => {
            void load();
          }, POLL_MS);
        }
      }
    }
    const onVisible = () => {
      if (document.visibilityState === "visible" && timer === undefined) void load();
    };
    document.addEventListener("visibilitychange", onVisible);
    void load();
    return () => {
      life.stopped = true;
      if (timer !== undefined) clearTimeout(timer);
      inFlight?.abort("unmount");
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [url]);
  return value;
}

/** Domiciliario: ruta por calles hacia la siguiente parada y tiempo estimado. */
export function CourierRouteCard({ orderId, status }: { orderId: string; status: string }) {
  const active = ROUTE_ACTIVE_STATUSES.has(status);
  const payload = usePolledJson(
    active ? `/api/proxy/orders/${encodeURIComponent(orderId)}/route` : null,
  );
  const route = useMemo(() => readCourierRoute(payload), [payload]);
  if (!active) return null;
  const center =
    route.state === "AVAILABLE"
      ? (route.path[Math.floor(route.path.length / 2)] ?? TOCANCIPA_CENTER)
      : TOCANCIPA_CENTER;
  return (
    <section className="dg-stack" data-testid="courier-route-card" style={{ gap: "8px" }}>
      <p role="status" data-testid="courier-route-eta" style={{ margin: 0, fontWeight: 600 }}>
        {payload === undefined ? "Calculando ruta…" : courierRouteText(route)}
      </p>
      {route.state === "AVAILABLE" ? (
        <DomigooMap
          center={center}
          zoom={14}
          markers={[]}
          route={route.path}
          interactive={false}
          allowZoom
          height={220}
          fallback="external"
        />
      ) : null}
    </section>
  );
}

/** Restaurante: solo el tiempo estimado; sin mapa ni posición del domiciliario. */
export function RestaurantOrderEta({ orderId, status }: { orderId: string; status: string }) {
  const active = ROUTE_ACTIVE_STATUSES.has(status);
  const payload = usePolledJson(
    active ? `/api/proxy/orders/${encodeURIComponent(orderId)}/route` : null,
  );
  if (!active || payload === undefined) return null;
  return (
    <p role="status" data-testid="restaurant-order-eta" style={{ margin: 0 }}>
      {restaurantEtaText(readRestaurantEta(payload))}
    </p>
  );
}

/**
 * Enlace público: minutos aproximados y, por decisión del dueño (07/12/2026), la ruta por calles
 * hasta la puerta sobre el mapa del domiciliario. Sin ruta, el mapa queda como antes.
 */
export function PublicTrackingEta({
  token,
  status,
  liveTracking,
}: {
  token: string;
  status: string;
  liveTracking?: LiveTrackingState | null;
}) {
  const active = PUBLIC_ETA_STATUSES.has(status);
  const payload = usePolledJson(
    active ? `/api/proxy/tracking/${encodeURIComponent(token)}/eta` : null,
  );
  const eta = active && payload !== undefined ? readPublicEta(payload) : null;
  const text = eta === null ? null : publicEtaText(eta);
  const route = eta?.state === "AVAILABLE" ? eta.route : null;
  return (
    <>
      {text === null ? null : (
        <p
          role="status"
          data-testid="tracking-eta"
          style={{ margin: "0.75rem 0 0", fontWeight: 600 }}
        >
          {text}
        </p>
      )}
      {liveTracking ? (
        <LiveCourierMap key={token} token={token} initial={liveTracking} route={route} />
      ) : null}
    </>
  );
}
