import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import {
  RestaurantOrdersError,
  type RestaurantOrderDetail,
  type RestaurantOrdersClient,
  type RestaurantOrderSummary,
} from "../api/restaurant-orders";
import { Text, useDesign } from "../ui/design";

const labels: Readonly<Record<string, string>> = {
  DRAFT: "Borrador",
  SEEKING_COURIER: "Buscando domiciliario",
  ACCEPTED: "Domiciliario asignado",
  ARRIVING_PICKUP: "En camino al restaurante",
  AT_PICKUP: "En el restaurante",
  PICKED_UP: "Pedido recogido",
  AT_DROPOFF: "En el punto de entrega",
  DELIVERED: "Entregado",
  CANCELLED_RESTAURANT: "Cancelado por restaurante",
  CANCELLED_ADMIN: "Cancelado por operaciones",
  EXPIRED: "Expirado",
  FAILED: "No se pudo completar",
};

function label(status: string): string {
  return Object.hasOwn(labels, status)
    ? (labels[status] ?? "Estado sin descripción")
    : "Estado sin descripción";
}

const tabs = [
  ["all", "Todos"],
  ["active", "Activos"],
  ["delivery", "En entrega"],
  ["finished", "Finalizados"],
] as const;

type Tab = (typeof tabs)[number][0];
const active = new Set(["DRAFT", "SEEKING_COURIER"]);
const delivery = new Set(["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP", "PICKED_UP", "AT_DROPOFF"]);
const finished = new Set([
  "DELIVERED",
  "CANCELLED_RESTAURANT",
  "CANCELLED_ADMIN",
  "EXPIRED",
  "FAILED",
]);

function isInTab(status: string, tab: Tab) {
  return (
    tab === "all" ||
    (tab === "active" && active.has(status)) ||
    (tab === "delivery" && delivery.has(status)) ||
    (tab === "finished" && finished.has(status))
  );
}

function localDate(date: string): string {
  return new Date(date).toLocaleString("es-CO", { timeZone: "America/Bogota" });
}

export function RestaurantOrdersScreen({ client }: { client: RestaurantOrdersClient }) {
  const { palette } = useDesign();
  const [orders, setOrders] = useState<RestaurantOrderSummary[] | null>(null);
  const [detail, setDetail] = useState<RestaurantOrderDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState("");
  const [tab, setTab] = useState<Tab>("all");
  const pending = useRef<AbortController | null>(null);
  const run = useCallback(
    async (orderId?: string) => {
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      setLoading(true);
      setFailure("");
      setDetail(null);
      if (!orderId) setOrders(null);
      try {
        if (orderId) {
          const result = await client.detail(orderId, request.signal);
          if (pending.current === request) setDetail(result);
        } else {
          const result = await client.list(request.signal);
          if (pending.current === request) setOrders(result);
        }
      } catch (error) {
        if (pending.current === request && !request.signal.aborted) {
          if (error instanceof RestaurantOrdersError && error.kind === "access") {
            setOrders(null);
            setFailure("No tienes acceso a esos pedidos con la sesión actual.");
          } else {
            setFailure("No pudimos consultar los pedidos. Actualiza la lista para reintentar.");
          }
        }
      } finally {
        if (pending.current === request) setLoading(false);
      }
    },
    [client],
  );

  useEffect(() => {
    void run();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [run]);

  const visibleOrders = orders?.filter((order) => isInTab(order.status, tab));
  return (
    <View
      style={{
        gap: 12,
        backgroundColor: palette.surface,
        borderColor: palette.border,
        borderWidth: 1,
        borderRadius: 16,
        padding: 14,
      }}
    >
      <Text accessibilityRole="header" style={{ fontSize: 19, fontWeight: "700" }}>
        Pedidos de mi restaurante
      </Text>
      <Text style={{ color: palette.muted }}>
        Consulta de solo lectura, sin pagos ni cambios de pedido.
      </Text>
      {failure ? <Text accessibilityRole="alert">{failure}</Text> : null}
      {loading ? <Text accessibilityLiveRegion="polite">Consultando pedidos...</Text> : null}
      <Pressable
        accessibilityRole="button"
        onPress={() => void run()}
        style={{ minHeight: 44, justifyContent: "center" }}
      >
        <Text style={{ fontWeight: "600" }}>Actualizar pedidos</Text>
      </Pressable>
      {detail ? (
        <View style={{ gap: 8 }}>
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              setDetail(null);
            }}
            style={{ minHeight: 44, justifyContent: "center" }}
          >
            <Text>Volver al listado</Text>
          </Pressable>
          <Text accessibilityRole="header" style={{ fontWeight: "700" }}>
            Pedido {detail.referenceCode}
          </Text>
          <Text>{label(detail.status)}</Text>
          {detail.events.length === 0 ? (
            <Text style={{ color: palette.muted }}>Sin cambios de estado disponibles.</Text>
          ) : null}
          {detail.events.map((entry, index) => (
            <Text key={entry.createdAt + "-" + String(index)} style={{ color: palette.muted }}>
              {label(entry.toStatus)} · {localDate(entry.createdAt)}
            </Text>
          ))}
        </View>
      ) : visibleOrders ? (
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {tabs.map(([id, title]) => (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityState={{ selected: tab === id }}
                onPress={() => {
                  setTab(id);
                }}
                style={{
                  minHeight: 44,
                  paddingHorizontal: 10,
                  justifyContent: "center",
                  borderRadius: 22,
                  borderWidth: 1,
                  borderColor: tab === id ? palette.accentText : palette.border,
                  backgroundColor: tab === id ? palette.accentBackground : palette.surface,
                }}
              >
                <Text
                  style={{
                    color: tab === id ? palette.accentText : palette.text,
                    fontWeight: "600",
                  }}
                >
                  {title}
                </Text>
              </Pressable>
            ))}
          </View>
          {visibleOrders.length === 0 ? (
            <Text style={{ color: palette.muted }}>No hay pedidos en esta vista.</Text>
          ) : null}
          {visibleOrders.map((order) => (
            <Pressable
              key={order.id}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel={"Ver pedido " + order.referenceCode}
              onPress={() => void run(order.id)}
              style={{
                minHeight: 44,
                borderColor: palette.border,
                borderWidth: 1,
                borderRadius: 12,
                padding: 10,
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 8,
              }}
            >
              <View
                accessible={false}
                style={{
                  width: 8,
                  height: 8,
                  borderRadius: 4,
                  marginTop: 6,
                  backgroundColor: palette.accentText,
                }}
              />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ fontWeight: "700" }}>
                  {order.referenceCode} · {label(order.status)}
                </Text>
                <Text style={{ color: palette.muted }}>
                  {order.branchName} · {localDate(order.createdAt)}
                </Text>
              </View>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}
