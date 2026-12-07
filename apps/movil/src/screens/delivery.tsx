import { BRAND_COLORS } from "@domigoo/brand";
import { Alert, StyleSheet, View } from "react-native";
import { Text, TextInput, useDesign } from "../ui/design";
import type { DesignPalette } from "../ui/layout";
import { useState } from "react";
import type { CourierOrderState } from "../api/client";
import { canReleaseOrder, contactLinks, mapsDirections } from "../state/journey";
import { Action } from "./action";

export function Delivery({
  order,
  busy,
  open,
  advance,
  cancel,
}: {
  order: CourierOrderState;
  busy: boolean;
  open: (url: string) => void;
  advance: (step: "arrive-pickup" | "at-pickup" | "at-dropoff") => void;
  cancel: (reason: string) => void;
}) {
  const { palette } = useDesign();
  const styles = createStyles(palette);
  const beforePickup = canReleaseOrder(order.status);
  const restaurant = beforePickup ? contactLinks(order.restaurantPhone) : null;
  const customer = contactLinks(order.customerPhone);
  const pickupMap = beforePickup
    ? mapsDirections(order.pickupLatitude, order.pickupLongitude)
    : null;
  const dropoffMap = mapsDirections(order.dropoffLatitude, order.dropoffLongitude);
  const [release, setRelease] = useState(false);
  const [reason, setReason] = useState("");
  return (
    <View style={styles.group}>
      <Text style={styles.heading}>Pedido en curso</Text>
      <Text>
        Recoger en:{" "}
        {[order.restaurantName, order.pickupAddress].filter(Boolean).join(" · ") ||
          "Sin dirección disponible"}
      </Text>
      <Text>Entregar en: {order.dropoffAddress ?? "Sin dirección disponible"}</Text>
      {restaurant ? (
        <>
          <Action
            title="Llamar al restaurante"
            onPress={() => {
              open(restaurant.tel);
            }}
          />
          {restaurant.whatsapp ? (
            <Action
              title="WhatsApp al restaurante"
              onPress={() => {
                if (restaurant.whatsapp) open(restaurant.whatsapp);
              }}
            />
          ) : null}
        </>
      ) : null}
      {customer ? (
        <>
          <Action
            title="Llamar al cliente"
            onPress={() => {
              open(customer.tel);
            }}
          />
          {customer.whatsapp ? (
            <Action
              title="WhatsApp al cliente"
              onPress={() => {
                if (customer.whatsapp) open(customer.whatsapp);
              }}
            />
          ) : null}
        </>
      ) : null}
      {pickupMap ? (
        <Action
          title="Cómo llegar a recoger"
          onPress={() => {
            open(pickupMap);
          }}
        />
      ) : null}
      {dropoffMap ? (
        <Action
          title="Cómo llegar a entregar"
          onPress={() => {
            open(dropoffMap);
          }}
        />
      ) : null}
      {order.status === "ACCEPTED" ? (
        <Action
          title="Voy a recoger"
          disabled={busy}
          onPress={() => {
            advance("arrive-pickup");
          }}
        />
      ) : null}
      {order.status === "ARRIVING_PICKUP" ? (
        <Action
          title="Llegué al restaurante"
          disabled={busy}
          onPress={() => {
            advance("at-pickup");
          }}
        />
      ) : null}
      {order.status === "PICKED_UP" ? (
        <Action
          title="Llegué al punto de entrega"
          disabled={busy}
          onPress={() => {
            advance("at-dropoff");
          }}
        />
      ) : null}
      {beforePickup ? (
        <View style={styles.group}>
          <Action
            title="No puedo hacer este pedido"
            color={BRAND_COLORS.errorText}
            disabled={busy}
            onPress={() => {
              setRelease((prev) => !prev);
            }}
          />
          {release ? (
            <>
              <TextInput
                accessibilityLabel="Motivo para soltar el pedido"
                placeholder="Explica qué pasó"
                maxLength={200}
                value={reason}
                onChangeText={setReason}
                multiline
                style={styles.input}
              />
              <Action
                title="Soltar pedido"
                disabled={busy || !reason.trim()}
                onPress={() => {
                  const trimmed = reason.trim();
                  if (!trimmed) return;
                  Alert.alert("¿Soltar este pedido?", "El restaurante recibirá el aviso.", [
                    { text: "Volver", style: "cancel" },
                    {
                      text: "Soltar pedido",
                      style: "destructive",
                      onPress: () => {
                        cancel(trimmed);
                      },
                    },
                  ]);
                }}
              />
            </>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

function createStyles(palette: DesignPalette) {
  return StyleSheet.create({
    group: { gap: 10 },
    heading: { color: palette.text, fontSize: 16, fontFamily: "DomigooMontserratBold" },
    input: {
      minHeight: 60,
      borderColor: palette.borderStrong,
      borderWidth: 1,
      borderRadius: 8,
      padding: 10,
      color: palette.text,
    },
  });
}
