// ORDEN 076 (D01c): motivo interno vs código público/seguro de cancelación sin datos sensibles.

export const COURIER_SUSPENDED_CANCEL_REASON = "courier_suspended";
export const COURIER_UNAVAILABLE_REASON_CODE = "COURIER_UNAVAILABLE" as const;

export type PublicCancelReasonCode = typeof COURIER_UNAVAILABLE_REASON_CODE;

/**
 * Mapea `orders.cancelReason` al código seguro expuesto hacia restaurante y seguimiento público.
 * Nunca expone «suspendido», motivos internos del admin ni datos del domiciliario.
 */
export function mapPublicCancelReasonCode(
  cancelReason: string | null | undefined,
): PublicCancelReasonCode | null {
  return cancelReason === COURIER_SUSPENDED_CANCEL_REASON ? COURIER_UNAVAILABLE_REASON_CODE : null;
}
