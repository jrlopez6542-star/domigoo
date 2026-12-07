"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { DomigooMap, type DomigooMapProps } from "./domigoo-map";
import {
  liveTrackingMessage,
  readLiveTracking,
  type LiveTrackingState,
} from "@/lib/maps/live-tracking";
import type { PublicRoute } from "@/lib/maps/route-view";
import { MAP_MARKER_STYLES, pinSvg } from "@/lib/maps/map-markers";
import { TOCANCIPA_CENTER } from "@/lib/maps/tocancipa";
import { TERMINAL_ORDER_STATUSES } from "@/lib/portal-helpers";

const NORMAL_INTERVAL = 10_000;
const MAX_BACKOFF = 60_000;

export function LiveCourierMap({
  token,
  initial,
  route = null,
}: {
  token: string;
  initial: LiveTrackingState;
  /** Ruta por calles hasta la puerta (enlace público); null = sin trazado. */
  route?: PublicRoute | null;
}) {
  const router = useRouter();
  const [value, setValue] = useState<LiveTrackingState | "missing">(initial);
  const [updatedAt, setUpdatedAt] = useState(Date.now);

  useEffect(() => {
    // Para cambios de PIN, cronología y estado se refresca también el resumen del servidor.
    setValue(initial);
    setUpdatedAt(Date.now());
    let lastStatus = initial.status;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let inFlight: AbortController | undefined;
    let stopped = TERMINAL_ORDER_STATUSES.has(lastStatus);
    let interval = NORMAL_INTERVAL;

    function schedule(delay: number) {
      if (timeout !== undefined) clearTimeout(timeout);
      if (!stopped && !inFlight && document.visibilityState === "visible") {
        timeout = setTimeout(() => {
          void poll();
        }, delay);
      }
    }

    async function poll() {
      if (stopped || inFlight || document.visibilityState !== "visible") return;
      const request = new AbortController();
      inFlight = request;
      const canApply = () => !stopped && !request.signal.aborted;
      const expiry = setTimeout(() => {
        request.abort("deadline");
      }, 8_000);
      try {
        const result = await fetch(`/api/proxy/tracking/${encodeURIComponent(token)}`, {
          cache: "no-store",
          referrerPolicy: "no-referrer",
          signal: request.signal,
        });
        if (!canApply()) return;
        if (result.status === 404) {
          stopped = true;
          setValue("missing");
          router.refresh();
          return;
        }
        if (!result.ok) throw new Error("Seguimiento no disponible");
        const next = readLiveTracking(await result.json());
        if (!next) throw new Error("Seguimiento no disponible");
        if (!canApply()) return;
        setUpdatedAt(Date.now());
        setValue(next);
        interval = NORMAL_INTERVAL;
        if (TERMINAL_ORDER_STATUSES.has(next.status)) stopped = true;
        if (lastStatus !== next.status) {
          lastStatus = next.status;
          router.refresh();
        }
      } catch {
        if (!stopped && (!request.signal.aborted || request.signal.reason === "deadline")) {
          interval = Math.min(MAX_BACKOFF, interval * 2);
          setValue({
            status: lastStatus,
            state:
              lastStatus === "PICKED_UP" || lastStatus === "AT_DROPOFF"
                ? "UNAVAILABLE"
                : "NOT_STARTED",
            point: null,
            ageSeconds: 0,
          });
        }
      } finally {
        clearTimeout(expiry);
        inFlight = undefined;
        schedule(interval);
      }
    }

    function handleVisibility() {
      if (document.visibilityState === "visible") {
        schedule(0);
      } else {
        if (timeout !== undefined) clearTimeout(timeout);
        inFlight?.abort("hidden");
        setValue((previous) =>
          typeof previous !== "string" && previous.point
            ? { ...previous, state: "UNAVAILABLE", point: null }
            : previous,
        );
      }
    }

    schedule(NORMAL_INTERVAL);
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      stopped = true;
      if (timeout !== undefined) clearTimeout(timeout);
      inFlight?.abort("cleanup");
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [initial, router, token]);

  if (value === "missing") return <p role="status">Este enlace ya no está disponible.</p>;
  if (TERMINAL_ORDER_STATUSES.has(value.status)) return null;
  const message = liveTrackingMessage({
    ...value,
    ageSeconds: value.ageSeconds + Math.max(0, Math.floor((Date.now() - updatedAt) / 1000)),
  });

  return (
    <section
      aria-label="Ubicación del domicilio"
      className="dg-stack"
      style={{ minWidth: 0, marginTop: "1rem" }}
    >
      <p role="status" aria-live="polite">
        {message}
      </p>
      {value.point || route ? (
        <DomigooMap
          center={value.point ?? route?.path[0] ?? TOCANCIPA_CENTER}
          zoom={14}
          markers={
            [
              ...(value.point
                ? [
                    {
                      id: "courier",
                      point: value.point,
                      label: "Ubicación aproximada del domiciliario",
                      kind: "courier" as const,
                    },
                  ]
                : []),
              ...(route
                ? [
                    {
                      id: "destination",
                      point: route.destination,
                      label: "Punto de entrega",
                      kind: "destination" as const,
                    },
                  ]
                : []),
            ] satisfies DomigooMapProps["markers"]
          }
          {...(route ? { route: route.path } : {})}
          interactive={false}
          allowZoom
          height={260}
        />
      ) : null}
      {value.point || route ? (
        <ul
          aria-label="Leyenda del mapa"
          data-testid="tracking-map-legend"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: "0.25rem 1rem",
            listStyle: "none",
            margin: 0,
            padding: 0,
            fontSize: "0.9rem",
            color: "#334155",
          }}
        >
          {value.point ? (
            <li style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <span
                aria-hidden="true"
                style={{
                  width: 14,
                  height: 14,
                  borderRadius: "50%",
                  background: MAP_MARKER_STYLES.courier.color,
                  border: `2px solid ${MAP_MARKER_STYLES.courier.outline}`,
                  boxShadow: "0 0 0 1px rgba(41, 36, 62, 0.6)",
                }}
              />
              {MAP_MARKER_STYLES.courier.legend}
            </li>
          ) : null}
          {route ? (
            <li style={{ display: "flex", alignItems: "center", gap: "0.4rem" }}>
              <span
                aria-hidden="true"
                style={{ display: "inline-flex", width: 14, height: 18 }}
                dangerouslySetInnerHTML={{ __html: pinSvg(MAP_MARKER_STYLES.destination) }}
              />
              {MAP_MARKER_STYLES.destination.legend}
            </li>
          ) : null}
        </ul>
      ) : null}
      {route ? (
        <p
          data-testid="tracking-route"
          data-route-points={route.path.length}
          style={{ margin: 0, color: "#334155", fontSize: "0.9rem" }}
        >
          Ruta por calles hasta el punto de entrega (aproximada).
        </p>
      ) : null}
    </section>
  );
}
