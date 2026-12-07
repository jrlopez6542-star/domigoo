import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";
import {
  copInteger,
  DraftError,
  paymentMethods,
  type DraftBranch,
  type DraftInput,
  type PaymentMethod,
  type RestaurantDraftsClient,
} from "../api/restaurant-drafts";
import { Text, TextInput, useDesign } from "../ui/design";

function failureMessage(error: unknown): string {
  return error instanceof DraftError && error.kind === "access"
    ? "No se confirmó el acceso a la sucursal con esta sesión."
    : error instanceof DraftError && error.kind === "invalid"
      ? "Revisa la sucursal, los montos y el medio de pago."
      : "No se pudo confirmar si el borrador quedó guardado. Revisa el listado antes de intentar otra vez.";
}
const formatCop = (value: number) => value.toLocaleString("es-CO") + " COP";

export function RestaurantDraftScreen({
  client,
  onBack,
}: {
  client: RestaurantDraftsClient;
  onBack: (notice?: string, draftId?: string) => void;
}) {
  const { palette } = useDesign();
  const active = useRef(false);
  const read = useRef<AbortController | null>(null);
  const sending = useRef(false);
  const [branches, setBranches] = useState<DraftBranch[]>([]);
  const [branchId, setBranchId] = useState("");
  const [food, setFood] = useState("");
  const [delivery, setDelivery] = useState("");
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [branchError, setBranchError] = useState("");
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [review, setReview] = useState<DraftInput | null>(null);
  const load = useCallback(async () => {
    read.current?.abort();
    const controller = new AbortController();
    read.current = controller;
    setLoading(true);
    setBranches([]);
    setBranchId("");
    setBranchError("");
    try {
      const values = await client.branches(controller.signal);
      if (!controller.signal.aborted && active.current) {
        setBranches(values);
        setBranchId(values.length === 1 ? (values[0]?.id ?? "") : "");
      }
    } catch {
      if (!controller.signal.aborted && active.current)
        setBranchError("No pudimos verificar tus sucursales activas.");
    } finally {
      if (!controller.signal.aborted && active.current) setLoading(false);
    }
  }, [client]);
  useEffect(() => {
    active.current = true;
    void load();
    return () => {
      active.current = false;
      read.current?.abort();
    };
  }, [load]);
  const selected = branches.find((branch) => branch.id === branchId);
  const check = () => {
    const foodAmountCop = copInteger(food);
    const deliveryFeeCop = copInteger(delivery);
    if (!selected || foodAmountCop === null || deliveryFeeCop === null || !method) {
      setError(
        "Selecciona la sucursal y el medio de pago. Escribe los valores en pesos enteros, sin puntos ni signos.",
      );
      return;
    }
    setError("");
    setReview({ branchId, foodAmountCop, deliveryFeeCop, paymentMethod: method });
  };
  const save = async () => {
    if (!review || sending.current || uncertain) return;
    sending.current = true;
    setBusy(true);
    setError("");
    try {
      const saved = await client.create(review);
      if (active.current) {
        const name = saved.referenceCode ? `Borrador ${saved.referenceCode}` : "Borrador";
        onBack(`${name} guardado. No se publicó ni se enviaron avisos.`, saved.id);
      }
    } catch (failure) {
      if (active.current) {
        setError(failureMessage(failure));
        if (!(failure instanceof DraftError) || failure.kind === "unknown-result")
          setUncertain(true);
      }
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  };
  const panel = {
    gap: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: palette.border,
    padding: 16,
    backgroundColor: palette.surface,
  };
  const pill = {
    minHeight: 44,
    justifyContent: "center" as const,
    borderWidth: 1,
    borderColor: palette.borderStrong,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 8,
  };
  const input = { ...pill, color: palette.text, backgroundColor: palette.background };
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ gap: 12, paddingBottom: 20 }}
    >
      <View style={panel}>
        <Text accessibilityRole="header" style={{ fontWeight: "700", fontSize: 20 }}>
          {review ? "Revisa el borrador" : "Nuevo domicilio · borrador"}
        </Text>
        <Text style={{ color: palette.muted }}>
          Este paso no publica el domicilio, no genera ofertas y no registra datos del cliente.
          DOMIGOO no cobra ni recibe dinero.
        </Text>
        <Text style={{ color: palette.muted }}>
          Para publicar todavía hace falta confirmar el punto de entrega, cotizar la tarifa y
          obtener previamente la autorización del cliente con el aviso vigente.
        </Text>
        {error ? (
          <Text accessibilityRole="alert" style={{ color: palette.errorText }}>
            {error}
          </Text>
        ) : null}
        {review ? (
          <>
            <Text>{selected?.label}</Text>
            <Text>Comida: {formatCop(review.foodAmountCop)}</Text>
            <Text>Domicilio sin cotizar: {formatCop(review.deliveryFeeCop)}</Text>
            <Text>Medio registrado: {paymentMethods[review.paymentMethod]}</Text>
            {!uncertain ? (
              <>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  accessibilityState={{ disabled: busy }}
                  onPress={() => void save()}
                  style={[pill, { backgroundColor: palette.primary, opacity: busy ? 0.65 : 1 }]}
                >
                  <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>
                    {busy ? "Guardando…" : "Confirmar y guardar borrador"}
                  </Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => {
                    setReview(null);
                    setError("");
                  }}
                  style={pill}
                >
                  <Text>Editar antes de guardar</Text>
                </Pressable>
              </>
            ) : null}
          </>
        ) : (
          <>
            <Text style={{ fontWeight: "700" }}>Sucursal activa</Text>
            {loading ? <Text accessibilityLiveRegion="polite">Consultando sucursales…</Text> : null}
            {branchError ? <Text accessibilityRole="alert">{branchError}</Text> : null}
            {!loading && !branches.length ? (
              <>
                {!branchError ? (
                  <Text>No tienes sucursales activas habilitadas para crear borradores.</Text>
                ) : null}
                <Pressable accessibilityRole="button" onPress={() => void load()} style={pill}>
                  <Text>Actualizar sucursales</Text>
                </Pressable>
              </>
            ) : null}
            {branches.map(({ id, label }) => (
              <Pressable
                key={id}
                accessibilityRole="radio"
                accessibilityState={{ checked: branchId === id }}
                onPress={() => {
                  setBranchId(id);
                }}
                style={[pill, branchId === id && { backgroundColor: palette.accentBackground }]}
              >
                <Text style={{ fontWeight: branchId === id ? "700" : "400" }}>{label}</Text>
              </Pressable>
            ))}
            <Text>Valor de la comida (COP)</Text>
            <TextInput
              accessibilityLabel="Valor de la comida en pesos"
              style={input}
              keyboardType="number-pad"
              maxLength={10}
              value={food}
              onChangeText={setFood}
            />
            <Text>Valor del domicilio sin cotizar (COP)</Text>
            <TextInput
              accessibilityLabel="Valor del domicilio en pesos"
              style={input}
              keyboardType="number-pad"
              maxLength={10}
              value={delivery}
              onChangeText={setDelivery}
            />
            <Text>Medio de pago registrado</Text>
            {Object.entries(paymentMethods).map(([id, label]) => (
              <Pressable
                key={id}
                accessibilityRole="radio"
                accessibilityState={{ checked: method === id }}
                onPress={() => {
                  setMethod(id as PaymentMethod);
                }}
                style={[pill, method === id && { backgroundColor: palette.accentBackground }]}
              >
                <Text style={{ fontWeight: method === id ? "700" : "400" }}>{label}</Text>
              </Pressable>
            ))}
            <Pressable
              accessibilityRole="button"
              disabled={!selected || loading}
              accessibilityState={{ disabled: !selected || loading }}
              onPress={check}
              style={[pill, { backgroundColor: palette.primary, opacity: selected ? 1 : 0.6 }]}
            >
              <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>Revisar borrador</Text>
            </Pressable>
          </>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          onPress={() => {
            onBack();
          }}
          style={pill}
        >
          <Text>Volver a mis pedidos</Text>
        </Pressable>
      </View>
    </ScrollView>
  );
}
