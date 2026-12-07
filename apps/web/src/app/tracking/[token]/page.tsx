import type { Metadata } from "next";
import { LiveCourierMap } from "@/components/live-courier-map";
import { readLiveTracking } from "@/lib/maps/live-tracking";
import { TrackingRefreshButton } from "@/components/tracking-refresh-button";
import { getWebServerConfig } from "@/lib/env";
import { orderStatusLabel } from "@/lib/order-status";
import {
  hasContactChannel,
  isPrivacyNoticePublished,
  PRIVACY_NOTICE_ROUTE,
  readProviderIdentity,
  SIC_URL,
  TRACKING_NOTICE_TEXT,
} from "@/lib/tracking-notices";

export const dynamic = "force-dynamic";

export function generateMetadata(): Metadata {
  const { appName } = getWebServerConfig();
  return {
    title: `${appName} — Seguimiento de pedido`,
    robots: {
      index: false,
      follow: false,
    },
  };
}

type TrackingPayload = {
  referenceCode: string;
  status: string;
  restaurantName: string;
  courierFirstName: string | null;
  cancelReasonCode?: string | null;
  deliveryPin?: string;
  locationState?: string;
  courierLocation?: unknown;
  events?: Array<{ fromStatus: string | null; toStatus: string; createdAt: string }>;
};

async function fetchTracking(token: string): Promise<TrackingPayload | null> {
  const { upstream } = getWebServerConfig();
  if (!upstream.ok) {
    console.error(
      `[domigoo-web-tracking] Configuración de Preview API incompleta o inválida (${upstream.missing.join(", ")}).`,
    );
    return null;
  }
  try {
    const res = await fetch(`${upstream.apiBaseUrl}/v1/tracking/${encodeURIComponent(token)}`, {
      cache: "no-store",
      headers: {
        accept: "application/json",
        ...upstream.headers,
      },
    });
    if (!res.ok) {
      return null;
    }
    const data = (await res.json()) as TrackingPayload;
    return data;
  } catch {
    return null;
  }
}

// ORDEN 045/041: el enlace a la política solo se muestra si hay un PRIVACY_NOTICE vigente.
// Ante cualquier error se omite (nunca se enlaza un borrador).
async function fetchPrivacyNoticePublished(): Promise<boolean> {
  const { upstream } = getWebServerConfig();
  if (!upstream.ok) {
    return false;
  }
  try {
    const res = await fetch(`${upstream.apiBaseUrl}/v1/legal-documents/current`, {
      cache: "no-store",
      headers: { accept: "application/json", ...upstream.headers },
    });
    if (!res.ok) {
      return false;
    }
    const data = (await res.json()) as { documents?: unknown };
    return isPrivacyNoticePublished(data.documents);
  } catch {
    return false;
  }
}

const linkTargetStyle = {
  display: "inline-flex",
  alignItems: "center",
  minHeight: "44px",
  fontWeight: 600,
  color: "var(--domigoo-indigo, #29243e)",
  textUnderlineOffset: "3px",
} as const;

function TrackingLegalNotices({
  restaurantName,
  privacyPublished,
}: {
  restaurantName: string;
  privacyPublished: boolean;
}) {
  const identity = readProviderIdentity();
  const contact = hasContactChannel(identity);
  return (
    <section
      data-testid="tracking-legal-notices"
      aria-labelledby="tracking-legal-title"
      style={{
        marginTop: "1.5rem",
        paddingTop: "1rem",
        borderTop: "1px solid #e2e8f0",
        color: "#334155",
        fontSize: "0.9rem",
        lineHeight: 1.5,
        overflowWrap: "anywhere",
      }}
    >
      <h2 id="tracking-legal-title" style={{ fontSize: "1.05rem", margin: "0 0 0.5rem" }}>
        Quién presta cada servicio
      </h2>
      <p data-testid="tracking-provider-intermediary" style={{ margin: "0 0 0.5rem" }}>
        {TRACKING_NOTICE_TEXT.intermediary}
      </p>
      {identity.responsibleName ? (
        <p data-testid="tracking-provider-responsible" style={{ margin: "0 0 0.25rem" }}>
          <strong>Responsable de DOMIGOO:</strong> {identity.responsibleName}
        </p>
      ) : null}
      {contact ? (
        <p data-testid="tracking-provider-contact" style={{ margin: "0 0 0.5rem" }}>
          <strong>Contacto:</strong>{" "}
          {identity.contactEmail ? (
            <a href={`mailto:${identity.contactEmail}`} style={linkTargetStyle}>
              {identity.contactEmail}
            </a>
          ) : null}
          {identity.contactEmail && identity.contactPhone ? " · " : null}
          {identity.contactPhone ? (
            <a href={`tel:${identity.contactPhone}`} style={linkTargetStyle}>
              {identity.contactPhone}
            </a>
          ) : null}
        </p>
      ) : null}

      <h3 style={{ fontSize: "0.95rem", margin: "0.75rem 0 0.25rem" }}>
        Datos del restaurante para reclamos
      </h3>
      <p data-testid="tracking-restaurant-claims" style={{ margin: 0 }}>
        <strong>Restaurante:</strong> {restaurantName}.
        {contact ? ` ${TRACKING_NOTICE_TEXT.restaurantClaims}` : null}
      </p>

      <h3 style={{ fontSize: "0.95rem", margin: "0.75rem 0 0.25rem" }}>Tus datos de entrega</h3>
      <p data-testid="tracking-customer-data-notice" style={{ margin: 0 }}>
        {TRACKING_NOTICE_TEXT.customerData}
      </p>
      {privacyPublished ? (
        <p style={{ margin: 0 }}>
          <a
            href={PRIVACY_NOTICE_ROUTE}
            data-testid="tracking-privacy-link"
            style={linkTargetStyle}
          >
            Política de tratamiento de datos
          </a>
        </p>
      ) : null}

      <h3 style={{ fontSize: "0.95rem", margin: "0.75rem 0 0.25rem" }}>Protección al consumidor</h3>
      <p data-testid="tracking-sic-notice" style={{ margin: 0 }}>
        {TRACKING_NOTICE_TEXT.sic}
      </p>
      <p style={{ margin: 0 }}>
        <a
          href={SIC_URL}
          target="_blank"
          rel="noopener noreferrer"
          data-testid="tracking-sic-link"
          style={linkTargetStyle}
        >
          www.sic.gov.co
        </a>
      </p>
    </section>
  );
}

export default async function TrackingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { appName } = getWebServerConfig();
  const tracking = await fetchTracking(token);
  const privacyPublished = tracking ? await fetchPrivacyNoticePublished() : false;

  if (!tracking) {
    return (
      <main
        style={{
          maxWidth: "34rem",
          margin: "3rem auto",
          padding: "2rem",
          backgroundColor: "#ffffff",
          borderRadius: "12px",
          border: "1px solid #e2e8f0",
        }}
      >
        <p style={{ fontSize: "0.875rem", color: "#475569", margin: 0 }}>{appName}</p>
        <h1 style={{ fontSize: "1.5rem", marginTop: "0.5rem" }}>
          Enlace de seguimiento no disponible
        </h1>
        <p style={{ color: "#475569", lineHeight: 1.5 }}>
          Este enlace ha vencido, fue revocado o no es válido. Solicita uno nuevo al restaurante si
          necesitas consultar tu pedido.
        </p>
      </main>
    );
  }

  const liveTracking = readLiveTracking(tracking);
  const statusLabel = orderStatusLabel(tracking.status);
  const isCourierUnavailable =
    tracking.status === "CANCELLED_ADMIN" && tracking.cancelReasonCode === "COURIER_UNAVAILABLE";

  return (
    <main
      style={{
        maxWidth: "34rem",
        margin: "3rem auto",
        padding: "2rem",
        backgroundColor: "#ffffff",
        borderRadius: "12px",
        border: "1px solid #e2e8f0",
      }}
    >
      <p style={{ fontSize: "0.875rem", color: "#475569", margin: 0 }}>{appName}</p>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
          marginTop: "0.5rem",
        }}
      >
        <h1 style={{ fontSize: "1.5rem", margin: 0 }}>Seguimiento de tu pedido</h1>
        <TrackingRefreshButton />
      </div>

      <div
        data-testid="tracking-status"
        style={{
          marginTop: "1rem",
          padding: "1rem",
          borderRadius: "8px",
          backgroundColor: "#f1f5f9",
        }}
      >
        <div style={{ fontSize: "0.875rem", color: "#475569" }}>Estado actual</div>
        <div style={{ fontSize: "1.125rem", fontWeight: 700, marginTop: "0.25rem" }}>
          {statusLabel}
        </div>
      </div>

      {isCourierUnavailable ? (
        <div
          data-testid="tracking-cancelled-notice"
          role="status"
          style={{
            marginTop: "1rem",
            padding: "1rem",
            borderRadius: "8px",
            border: "1px solid #0f766e",
            backgroundColor: "#f0fdfa",
            color: "#134e4a",
            fontWeight: 600,
          }}
        >
          Pedido cancelado. El restaurante te contactará.
        </div>
      ) : null}

      <p style={{ marginTop: "1rem", color: "#334155" }}>
        <strong>Restaurante:</strong> {tracking.restaurantName} · <strong>Referencia:</strong>{" "}
        <code>{tracking.referenceCode}</code>
      </p>
      {!isCourierUnavailable && tracking.courierFirstName ? (
        <p style={{ marginTop: "0.5rem", color: "#334155" }}>
          <strong>Domiciliario:</strong> {tracking.courierFirstName}
        </p>
      ) : null}

      {liveTracking ? <LiveCourierMap key={token} token={token} initial={liveTracking} /> : null}

      {tracking.deliveryPin ? (
        <section
          data-testid="delivery-pin-box"
          style={{
            marginTop: "1.25rem",
            padding: "1rem",
            borderRadius: "8px",
            border: "2px solid #0f766e",
            backgroundColor: "#f0fdfa",
          }}
        >
          <div style={{ fontSize: "0.875rem", color: "#115e59", fontWeight: 600 }}>
            PIN de entrega
          </div>
          <div
            data-testid="delivery-pin-value"
            style={{ fontSize: "1.75rem", fontWeight: 800, letterSpacing: "0.25em" }}
          >
            {tracking.deliveryPin}
          </div>
          <p style={{ fontSize: "0.875rem", color: "#134e4a", marginBottom: 0 }}>
            Entrega este PIN únicamente al domiciliario cuando recibas tu pedido.
          </p>
        </section>
      ) : null}

      {tracking.events && tracking.events.length > 0 ? (
        <section data-testid="tracking-timeline" style={{ marginTop: "1.5rem" }}>
          <h2 style={{ fontSize: "1.05rem", margin: "0 0 0.75rem" }}>Historial de estado</h2>
          <ol style={{ margin: 0, paddingLeft: "1.25rem", display: "grid", gap: "0.5rem" }}>
            {tracking.events.map((ev, index) => {
              const label = orderStatusLabel(ev.toStatus);
              return (
                <li key={`${ev.toStatus}-${ev.createdAt}-${String(index)}`}>
                  <strong>{label}</strong>{" "}
                  <span style={{ color: "#475569", fontSize: "0.85rem" }}>
                    ·{" "}
                    {new Date(ev.createdAt).toLocaleString("es-CO", {
                      timeZone: "America/Bogota",
                    })}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>
      ) : null}

      <TrackingLegalNotices
        restaurantName={tracking.restaurantName}
        privacyPublished={privacyPublished}
      />
    </main>
  );
}
