import { readFileSync } from "node:fs";
import path from "node:path";
import {
  buildRepublishPrefill,
  COURIER_UNAVAILABLE_CANCEL_NOTICE,
  COURIER_UNAVAILABLE_REASON_CODE,
  isCourierUnavailableCancellation,
  PUBLIC_TRACKING_COURIER_UNAVAILABLE_NOTICE,
} from "./restaurant-wave-search";

describe("ORDEN 076 — D01c: avisos en web del restaurante y seguimiento público", () => {
  it("reconoce únicamente CANCELLED_ADMIN con cancelReasonCode=COURIER_UNAVAILABLE", () => {
    expect(
      isCourierUnavailableCancellation({
        status: "CANCELLED_ADMIN",
        cancelReasonCode: COURIER_UNAVAILABLE_REASON_CODE,
      }),
    ).toBe(true);
    expect(
      isCourierUnavailableCancellation({
        status: "CANCELLED_ADMIN",
        cancelReasonCode: null,
      }),
    ).toBe(false);
    expect(
      isCourierUnavailableCancellation({
        status: "CANCELLED_RESTAURANT",
        cancelReasonCode: COURIER_UNAVAILABLE_REASON_CODE,
      }),
    ).toBe(false);
    expect(isCourierUnavailableCancellation(null)).toBe(false);
    expect(isCourierUnavailableCancellation(undefined)).toBe(false);
  });

  it("usa los textos exactos exigidos y nunca menciona la palabra «suspendido» ni datos internos", () => {
    expect(COURIER_UNAVAILABLE_CANCEL_NOTICE).toBe(
      "El domiciliario asignado ya no está disponible y cancelamos este pedido antes de la recogida. Puedes publicarlo de nuevo.",
    );
    expect(PUBLIC_TRACKING_COURIER_UNAVAILABLE_NOTICE).toBe(
      "Pedido cancelado. El restaurante te contactará.",
    );
    expect(COURIER_UNAVAILABLE_CANCEL_NOTICE.toLowerCase()).not.toContain("suspend");
    expect(PUBLIC_TRACKING_COURIER_UNAVAILABLE_NOTICE.toLowerCase()).not.toContain("suspend");
  });

  it("buildRepublishPrefill reutiliza la precarga de ORDEN 059 con declaraciones sin marcar y campos faltantes vacíos", () => {
    const full = buildRepublishPrefill({
      foodAmountCop: 34000,
      deliveryFeeCop: 6500,
      paymentMethod: "TRANSFER",
      customerName: "Cliente 076",
      customerPhone: "+573007600001",
      dropoffAddress: "Calle 76 # 4-10, Tocancipá",
    });
    expect(full).toEqual({
      foodAmountCop: "34000",
      deliveryFeeCop: "6500",
      paymentMethod: "TRANSFER",
      customerName: "Cliente 076",
      customerPhone: "+573007600001",
      dropoffAddress: "Calle 76 # 4-10, Tocancipá",
      publishMode: "OPEN",
      customerDataDeclared: false,
      geoConsentChecked: false,
    });

    const partial = buildRepublishPrefill({
      foodAmountCop: null,
      deliveryFeeCop: null,
      paymentMethod: null,
      customerName: null,
      customerPhone: null,
      dropoffAddress: null,
    });
    expect(partial).toEqual({
      foodAmountCop: "",
      deliveryFeeCop: "",
      paymentMethod: "CASH",
      customerName: "",
      customerPhone: "",
      dropoffAddress: "",
      publishMode: "OPEN",
      customerDataDeclared: false,
      geoConsentChecked: false,
    });
  });

  it("verifica que el portal del restaurante y el seguimiento público conectan el aviso y la ocultación del domiciliario", () => {
    const restaurantPortal = readFileSync(
      path.join(process.cwd(), "src/components/restaurant-portal.tsx"),
      "utf8",
    );
    const trackingPage = readFileSync(
      path.join(process.cwd(), "src/app/tracking/[token]/page.tsx"),
      "utf8",
    );
    const clientPortal = readFileSync(
      path.join(process.cwd(), "src/components/client-portal.tsx"),
      "utf8",
    );

    expect(restaurantPortal).toContain("isCourierUnavailableCancellation");
    expect(restaurantPortal).toContain("COURIER_UNAVAILABLE_CANCEL_NOTICE");
    expect(restaurantPortal).toContain("order-courier-unavailable-notice-");
    expect(restaurantPortal).toContain("order-detail-courier-unavailable-notice");
    expect(restaurantPortal).toContain("handleRepublishOrder");

    expect(trackingPage).toContain("isCourierUnavailable");
    expect(trackingPage).toContain("Pedido cancelado. El restaurante te contactará.");
    expect(trackingPage).toContain("tracking-cancelled-notice");
    expect(trackingPage).toContain("!isCourierUnavailable && tracking.courierFirstName");

    expect(clientPortal).toContain("client-tracking-cancelled-notice");
    expect(clientPortal).toContain("Pedido cancelado. El restaurante te contactará.");
  });
});
