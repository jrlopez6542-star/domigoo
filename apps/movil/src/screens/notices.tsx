import { useEffect, useState } from "react";
import { View } from "react-native";
import type { MobileNotice } from "../api/client";
import { Text, useDesign } from "../ui/design";

const LABELS: Record<string, string> = {
  OFFER_NEW: "Nueva oferta de domicilio",
  OFFER_WITHDRAWN: "Una oferta cambió",
  ORDER_CANCELLED: "Pedido cancelado",
  ORDER_ASSIGNED: "Domicilio asignado",
  ORDER_STATUS: "Cambio de estado del pedido",
  ORDER_PICKED_UP: "Pedido recogido",
  ORDER_DELIVERED: "Pedido entregado",
  VERIFICATION_DECISION: "Novedad en tu verificación",
  OPERATIONAL_INCIDENT: "Novedad operativa",
  APP_UPDATE: "Nueva versión disponible",
};
export function NoticeCenter({ load }: { load: () => Promise<MobileNotice[]> }) {
  const { palette } = useDesign();
  const [items, setItems] = useState<MobileNotice[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let stopped = false;
    let busy = false;
    const refresh = async () => {
      if (busy) return;
      busy = true;
      try {
        const notices = await load();
        if (!stopped) {
          setItems(notices);
          setFailed(false);
        }
      } catch {
        if (!stopped) setFailed(true);
      } finally {
        busy = false;
      }
    };
    void refresh();
    const timer = setInterval(() => {
      void refresh();
    }, 45_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [load]);
  return (
    <View
      style={{
        borderColor: palette.border,
        backgroundColor: palette.surface,
        borderWidth: 1,
        borderRadius: 16,
        padding: 14,
        gap: 10,
      }}
    >
      <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: "700" }}>
        Notificaciones
      </Text>
      {failed ? (
        <Text style={{ color: palette.muted }}>
          No pudimos actualizar. Reintentaremos mientras esta sección esté abierta.
        </Text>
      ) : null}
      {!items && !failed ? <Text style={{ color: palette.muted }}>Cargando novedades…</Text> : null}
      {items?.length === 0 ? (
        <Text style={{ color: palette.muted }}>No hay novedades recientes.</Text>
      ) : null}
      {items?.map((item) => (
        <View
          key={item.id}
          style={{ borderTopColor: palette.border, borderTopWidth: 1, paddingTop: 8, gap: 4 }}
        >
          <Text style={{ fontWeight: "600" }}>{LABELS[item.template] ?? "Novedad de DOMIGOO"}</Text>
          <Text style={{ color: palette.muted, fontSize: 13 }}>
            {new Date(item.createdAt).toLocaleString("es-CO")}
          </Text>
        </View>
      ))}
    </View>
  );
}
