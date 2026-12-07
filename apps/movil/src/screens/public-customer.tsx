import { BRAND_COLORS, BRAND_RADII } from "@domigoo/brand";
import { useEffect, useMemo, useState } from "react";
import { AppState, Linking, StyleSheet, View } from "react-native";
import {
  customerMilestones,
  customerMilestoneIndex,
  customerStatusLabels,
  makePublicCustomerApi,
  parsePublicTrackingToken,
  PublicCustomerError,
  type CustomerTracking,
  type PublicRestaurant,
} from "../api/public-customer";
import { Text, TextInput, useDesign } from "../ui/design";
import type { DesignPalette } from "../ui/layout";
import { Action } from "./action";

type CustomerMode = "directory" | "tracking";
type DirectoryState = { items: PublicRestaurant[]; nextOffset: number | null };
type Props = {
  apiOrigin: string;
  webOrigin: string | null;
  initialScreen: CustomerMode;
  initialTracking?: string;
  onBack: () => void;
};

const labels: Record<string, string> = {
  "not-found":
    "Enlace no disponible. Puede haber vencido o sido revocado. Solicita uno nuevo al restaurante.",
  offline: "No pudimos conectar. Comprueba tu conexión y vuelve a intentar.",
  invalid: "La respuesta no está disponible en este momento.",
  unavailable: "El servicio no está disponible por ahora. Intenta de nuevo.",
};
const UNAVAILABLE_LABEL = "El servicio no está disponible por ahora. Intenta de nuevo.";
const errorLabel = (e: unknown): string =>
  e instanceof PublicCustomerError ? (labels[e.code] ?? UNAVAILABLE_LABEL) : UNAVAILABLE_LABEL;

export function PublicCustomerScreen({
  apiOrigin,
  webOrigin,
  initialScreen,
  initialTracking,
  onBack,
}: Props) {
  const { palette } = useDesign();
  const styles = useMemo(() => createStyles(palette), [palette]);
  const api = useMemo(() => makePublicCustomerApi(apiOrigin), [apiOrigin]);
  const [mode, setMode] = useState<CustomerMode>(initialScreen);
  const [query, setQuery] = useState("");
  const [submittedQuery, setSubmittedQuery] = useState("");
  const [page, setPage] = useState<DirectoryState | null>(null);
  const [offset, setOffset] = useState(0);
  const [dirRefresh, setDirRefresh] = useState(0);
  const [dirLoading, setDirLoading] = useState(false);
  const [dirError, setDirError] = useState("");
  const [selected, setSelected] = useState<PublicRestaurant | null>(null);
  const [contactError, setContactError] = useState("");
  const [input, setInput] = useState(initialTracking ?? "");
  const [token, setToken] = useState<string | null>(() =>
    initialTracking ? parsePublicTrackingToken(initialTracking, webOrigin) : null,
  );
  const [trackNonce, setTrackNonce] = useState(0);
  const [tracking, setTracking] = useState<CustomerTracking | null>(null);
  const [trackingError, setTrackingError] = useState("");
  const [trackingLoading, setTrackingLoading] = useState(false);
  const [foreground, setForeground] = useState(AppState.currentState === "active");

  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      setForeground(state === "active");
    });
    return () => {
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (mode !== "directory") return;
    const request = new AbortController();
    setDirLoading(true);
    setDirError("");
    void api
      .list(submittedQuery, offset, request.signal)
      .then((result) => {
        if (request.signal.aborted) return;
        setPage((current) => ({
          items: offset && current ? [...current.items, ...result.items] : result.items,
          nextOffset: result.nextOffset,
        }));
      })
      .catch((error: unknown) => {
        if (!request.signal.aborted) setDirError(errorLabel(error));
      })
      .finally(() => {
        if (!request.signal.aborted) setDirLoading(false);
      });
    return () => {
      request.abort();
    };
  }, [api, dirRefresh, mode, offset, submittedQuery]);

  useEffect(() => {
    if (mode !== "tracking" || !token || !foreground) {
      setTracking(null);
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const request = new AbortController();
    async function sync(id: string) {
      setTrackingLoading(true);
      setTrackingError("");
      try {
        const result = await api.track(id, request.signal);
        if (request.signal.aborted) return;
        setTracking(result);
        if (
          ![
            "DELIVERED",
            "CANCELLED_ADMIN",
            "CANCELLED_COURIER",
            "CANCELLED_RESTAURANT",
            "FAILED",
            "EXPIRED",
          ].includes(result.status)
        ) {
          timer = setTimeout(() => void sync(id), 15000);
        }
      } catch (err) {
        if (request.signal.aborted) return;
        setTracking(null);
        setTrackingError(errorLabel(err));
      } finally {
        if (!request.signal.aborted) setTrackingLoading(false);
      }
    }
    void sync(token);
    return () => {
      request.abort();
      if (timer) clearTimeout(timer);
    };
  }, [api, foreground, mode, token, trackNonce]);

  function showDirectory() {
    setPage(null);
    setOffset(0);
    setMode("directory");
    setSelected(null);
  }
  const progress = tracking ? customerMilestoneIndex(tracking.status) : null;

  function search() {
    setPage(null);
    setOffset(0);
    setSubmittedQuery(query.trim());
    setDirRefresh((n) => n + 1);
  }
  function track() {
    const next = parsePublicTrackingToken(input, webOrigin);
    setTracking(null);
    if (!next) {
      setToken(null);
      setTrackingError("Ingresa un código o un enlace de seguimiento válido de DOMIGOO.");
      return;
    }
    setToken(next);
    setTrackNonce((n) => n + 1);
  }

  return (
    <View style={styles.shell}>
      <View style={styles.heading}>
        <Text accessibilityRole="header" style={styles.headerText}>
          {mode === "directory"
            ? selected
              ? selected.name
              : "Restaurantes en Tocancipá"
            : "Seguimiento"}
        </Text>
        <Action
          title={selected ? "Volver al directorio" : "Volver a inicio"}
          onPress={() => {
            if (selected) {
              setSelected(null);
              setContactError("");
            } else onBack();
          }}
        />
      </View>
      <View style={styles.actions}>
        <Action title="Restaurantes" disabled={mode === "directory"} onPress={showDirectory} />
        <Action
          title="Seguir pedido"
          disabled={mode === "tracking"}
          onPress={() => {
            setMode("tracking");
            setSelected(null);
          }}
        />
      </View>
      {mode === "directory" && !selected ? (
        <>
          <View style={styles.card}>
            <Text>
              Conecta directamente con un restaurante para hacer tu pedido. DOMIGOO no vende
              productos ni cobra tu pedido.
            </Text>
            <TextInput
              accessibilityLabel="Buscar restaurante"
              placeholder="Buscar restaurante o barrio"
              autoCorrect={false}
              maxLength={120}
              returnKeyType="search"
              value={query}
              onChangeText={setQuery}
              onSubmitEditing={search}
              style={styles.input}
            />
            <Action title="Buscar" color={BRAND_COLORS.turquoise} onPress={search} />
          </View>
          {dirLoading ? (
            <Text accessibilityLiveRegion="polite">Consultando restaurantes…</Text>
          ) : null}
          {dirError ? (
            <View style={styles.card}>
              <Text style={styles.error} accessibilityRole="alert">
                {dirError}
              </Text>
              <Action
                title="Reintentar directorio"
                onPress={() => {
                  setDirRefresh((n) => n + 1);
                }}
              />
            </View>
          ) : null}
          {page?.items.map((item, i) => (
            <View style={styles.card} key={i}>
              <Text style={styles.title}>{item.name}</Text>
              <Text style={styles.muted}>
                {item.branch}
                {item.neighborhood ? ` · ${item.neighborhood}` : ""}
              </Text>
              <Action
                title="Ver restaurante"
                onPress={() => {
                  setSelected(item);
                }}
              />
            </View>
          ))}
          {page?.items.length === 0 && !dirLoading && !dirError ? (
            <Text>No encontramos restaurantes publicados con esa búsqueda.</Text>
          ) : null}
          {page?.nextOffset != null ? (
            <Action
              title="Cargar más"
              disabled={dirLoading}
              onPress={() => {
                if (page.nextOffset != null) setOffset(page.nextOffset);
              }}
            />
          ) : null}
        </>
      ) : selected && mode === "directory" ? (
        <View style={styles.card}>
          <Text style={styles.title}>{selected.branch}</Text>
          {selected.neighborhood ? <Text>{selected.neighborhood}</Text> : null}
          <Text style={styles.muted}>
            Confirma disponibilidad, horario, precios, pago y entrega directamente con el
            restaurante.
          </Text>
          <Action
            title="Contactar por WhatsApp"
            color={BRAND_COLORS.turquoise}
            onPress={() => {
              setContactError("");
              void Linking.openURL(selected.whatsappUrl).catch(() => {
                setContactError("No se pudo abrir WhatsApp en este dispositivo.");
              });
            }}
          />
          {contactError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {contactError}
            </Text>
          ) : null}
        </View>
      ) : (
        <>
          <View style={styles.card}>
            <Text>Pega el código o enlace que compartió el restaurante.</Text>
            <TextInput
              accessibilityLabel="Código o enlace de seguimiento"
              placeholder="Código o enlace"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={400}
              value={input}
              onChangeText={(next) => {
                setInput(next);
                if (token) {
                  setToken(null);
                  setTracking(null);
                }
                setTrackingError("");
                setTrackingLoading(false);
              }}
              onSubmitEditing={track}
              style={styles.input}
            />
            <Action
              title="Consultar estado"
              color={BRAND_COLORS.turquoise}
              disabled={!input.trim()}
              onPress={track}
            />
          </View>
          {trackingLoading ? (
            <Text accessibilityLiveRegion="polite">Consultando estado…</Text>
          ) : null}
          {trackingError ? (
            <Text accessibilityRole="alert" style={styles.error}>
              {trackingError}
            </Text>
          ) : null}
          {tracking && foreground ? (
            <>
              <View style={styles.card}>
                <View style={styles.summary}>
                  <Text style={styles.title}>#{tracking.reference.replace(/^#/u, "")}</Text>
                  <Text style={styles.status}>{customerStatusLabels[tracking.status]}</Text>
                </View>
                <Text>{tracking.restaurant}</Text>
                {progress != null ? (
                  <View
                    style={styles.milestones}
                    accessibilityLabel={`Progreso: ${customerMilestones[progress] ?? ""}`}
                  >
                    {customerMilestones.map((label, index) => (
                      <View style={styles.milestone} key={label}>
                        <View
                          style={[
                            styles.miniDot,
                            index <= progress ? styles.miniDotActive : undefined,
                          ]}
                        />
                        <Text style={styles.milestoneText}>{label}</Text>
                      </View>
                    ))}
                  </View>
                ) : null}
                {tracking.courierUnavailable ? (
                  <Text>
                    El domiciliario ya no está disponible. Contacta al restaurante si necesitas
                    ayuda.
                  </Text>
                ) : null}
              </View>
              {progress === 3 ? (
                <View style={styles.card}>
                  <Text style={styles.title}>Ubicación en entrega</Text>
                  <Text style={styles.muted}>
                    {tracking.location === "LIVE"
                      ? "La ubicación se actualizó recientemente."
                      : tracking.location === "STALE"
                        ? "La ubicación no se ha actualizado recientemente."
                        : "La ubicación no está disponible en este momento."}
                  </Text>
                </View>
              ) : null}
              {tracking.firstName ? (
                <View style={styles.card}>
                  <Text style={styles.muted}>Tu domiciliario</Text>
                  <Text style={styles.title}>{tracking.firstName}</Text>
                </View>
              ) : null}
              {tracking.deliveryPin ? (
                <View style={styles.card}>
                  <Text style={styles.title}>PIN de entrega</Text>
                  <Text style={styles.pin} selectable>
                    {tracking.deliveryPin}
                  </Text>
                  <Text>Compártelo únicamente con el domiciliario cuando recibas el pedido.</Text>
                </View>
              ) : null}
              {tracking.events.length ? (
                <View style={styles.card}>
                  <Text style={styles.title}>Historial del pedido</Text>
                  {tracking.events.map((event, i) => (
                    <View style={styles.timeline} key={i}>
                      <View style={styles.dot} />
                      <View style={styles.timelineText}>
                        <Text>{customerStatusLabels[event.status]}</Text>
                        <Text style={styles.muted}>
                          {new Date(event.createdAt).toLocaleString("es-CO")}
                        </Text>
                      </View>
                    </View>
                  ))}
                </View>
              ) : null}
              <View style={styles.card}>
                <Text style={styles.title}>¿Necesitas ayuda con el pedido?</Text>
                <Text>
                  Contacta al restaurante por el canal que usaste para hacer tu pedido. No compartas
                  el enlace ni el PIN con otras personas.
                </Text>
              </View>
            </>
          ) : null}
        </>
      )}
    </View>
  );
}

function createStyles(p: DesignPalette) {
  return StyleSheet.create({
    shell: { width: "100%", gap: 12 },
    heading: {
      backgroundColor: p.surface,
      borderRadius: BRAND_RADII.md,
      borderWidth: 1,
      borderColor: p.border,
      padding: 14,
      gap: 10,
    },
    headerText: { color: p.text, fontFamily: "DomigooMontserratBold", fontSize: 19 },
    actions: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
    card: {
      width: "100%",
      backgroundColor: p.surface,
      borderWidth: 1,
      borderColor: p.border,
      padding: 14,
      borderRadius: BRAND_RADII.md,
      gap: 10,
    },
    input: {
      borderWidth: 1,
      borderColor: p.borderStrong,
      borderRadius: BRAND_RADII.sm,
      backgroundColor: p.background,
      paddingHorizontal: 12,
      minHeight: 48,
    },
    summary: {
      flexDirection: "row",
      justifyContent: "space-between",
      alignItems: "flex-start",
      gap: 8,
      flexWrap: "wrap",
    },
    status: {
      backgroundColor: p.accentBackground,
      color: p.accentText,
      borderRadius: BRAND_RADII.pill,
      paddingHorizontal: 9,
      paddingVertical: 4,
      fontSize: 12,
      fontWeight: "700",
    },
    milestones: { flexDirection: "row", flexWrap: "wrap", paddingTop: 5, rowGap: 12 },
    milestone: {
      flexGrow: 1,
      minWidth: 42,
      flexBasis: "20%",
      alignItems: "center",
      paddingHorizontal: 1,
      gap: 5,
    },
    milestoneText: { color: p.muted, fontSize: 10, textAlign: "center" },
    miniDot: {
      width: 12,
      height: 12,
      borderWidth: 1,
      borderColor: p.borderStrong,
      borderRadius: BRAND_RADII.pill,
    },
    miniDotActive: { backgroundColor: BRAND_COLORS.turquoise, borderColor: p.accentText },
    title: { color: p.text, fontFamily: "DomigooMontserratBold", fontSize: 16 },
    muted: { color: p.muted, fontSize: 13 },
    pin: {
      color: p.accentText,
      backgroundColor: p.accentBackground,
      borderRadius: BRAND_RADII.sm,
      textAlign: "center",
      padding: 12,
      fontSize: 23,
      letterSpacing: 3,
      fontWeight: "700",
    },
    error: {
      color: p.errorText,
      backgroundColor: p.errorBg,
      padding: 10,
      borderRadius: BRAND_RADII.sm,
      fontWeight: "600",
    },
    timeline: { flexDirection: "row", alignItems: "flex-start", gap: 12, paddingVertical: 5 },
    timelineText: { flex: 1, gap: 4 },
    dot: {
      width: 12,
      height: 12,
      marginTop: 4,
      backgroundColor: BRAND_COLORS.turquoise,
      borderColor: p.borderStrong,
      borderWidth: 1,
      borderRadius: BRAND_RADII.pill,
    },
  });
}
