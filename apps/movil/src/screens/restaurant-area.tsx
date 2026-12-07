import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { CourierApiClient } from "../api/client";
import { RestaurantOrdersClient, RestaurantOrdersError } from "../api/restaurant-orders";
import { RestaurantDraftsClient } from "../api/restaurant-drafts";
import { RestaurantDraftScreen } from "./restaurant-draft";
import { RestaurantOrdersScreen } from "./restaurant-orders";
import { NoticeCenter } from "./notices";
import { Text, TextInput, useDesign } from "../ui/design";
import { sessionKeyForOrigin } from "../state/session";

type Status = "checking" | "login" | "ready" | "offline";
const invalidSession = (e: unknown) => e instanceof RestaurantOrdersError && e.kind === "access";

export function RestaurantArea({
  apiOrigin,
  webOrigin = null,
  onBack,
}: {
  apiOrigin: string;
  webOrigin?: string | null;
  onBack: () => void;
}) {
  const { palette } = useDesign();
  const storageKey = sessionKeyForOrigin(apiOrigin) + "_restaurant";
  const [client] = useState(() => new CourierApiClient(apiOrigin));
  const token = useRef<string | null>(null);
  const locked = useRef(false);
  const mounted = useRef(false);
  const isMounted = useCallback(() => mounted.current, []);
  const [orders] = useState(
    () =>
      new RestaurantOrdersClient(apiOrigin, () => Promise.resolve(token.current), undefined, {
        allowPrivateLab: apiOrigin === "http://127.0.0.1:18101",
      }),
  );
  const [drafts] = useState(
    () =>
      new RestaurantDraftsClient(apiOrigin, () => Promise.resolve(token.current), undefined, {
        allowPrivateLab: apiOrigin === "http://127.0.0.1:18101",
      }),
  );
  const [drafting, setDrafting] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [ordersKey, setOrdersKey] = useState(0);
  const [status, setStatus] = useState<Status>("checking");
  const [feedback, setFeedback] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [showNotices, setShowNotices] = useState(false);
  const notices = useCallback(() => client.recentNotices(), [client]);
  const restore = useCallback(async () => {
    if (isMounted()) setStatus("checking");
    try {
      const saved = await SecureStore.getItemAsync(storageKey);
      if (!isMounted()) return;
      if (!saved) {
        setStatus("login");
        return;
      }
      token.current = saved;
      client.setToken(saved);
      await orders.list();
      if (isMounted()) setStatus("ready");
    } catch (error) {
      if (!isMounted()) return;
      if (invalidSession(error)) {
        token.current = null;
        client.setToken(null);
        await SecureStore.deleteItemAsync(storageKey).catch(() => undefined);
        if (isMounted()) setStatus("login");
      } else setStatus("offline");
    }
  }, [client, orders, storageKey]);
  useEffect(() => {
    mounted.current = true;
    void restore();
    return () => {
      mounted.current = false;
      token.current = null;
      client.setToken(null);
    };
  }, [restore, client]);
  const submit = async () => {
    if (locked.current || !identifier.trim() || !password) return;
    locked.current = true;
    setBusy(true);
    setFeedback("");
    try {
      const identity = await client.login(identifier, password);
      if (!isMounted()) {
        await client.logout().catch(() => undefined);
        client.setToken(null);
        return;
      }
      if (identity.mustChangePassword) throw new Error("CHANGE_PASSWORD");
      if (typeof identity.token !== "string" || !identity.token) throw new Error("NO_SESSION");
      token.current = identity.token;
      await orders.list();
      if (!isMounted()) {
        await client.logout().catch(() => undefined);
        return;
      }
      await SecureStore.setItemAsync(storageKey, identity.token);
      if (isMounted()) {
        setIdentifier("");
        setPassword("");
        setStatus("ready");
      }
    } catch (e) {
      if (token.current !== null || (e instanceof Error && e.message === "CHANGE_PASSWORD")) {
        await client.logout().catch(() => undefined);
      }
      token.current = null;
      client.setToken(null);
      if (isMounted()) {
        setPassword("");
        setFeedback(
          e instanceof Error && e.message === "CHANGE_PASSWORD"
            ? "Cambia tu contraseña desde el portal del restaurante antes de volver."
            : "No pudimos confirmar el acceso de restaurante con esta cuenta.",
        );
      }
    } finally {
      locked.current = false;
      if (isMounted()) setBusy(false);
    }
  };
  const signOut = async () => {
    setShowNotices(false);
    try {
      await SecureStore.deleteItemAsync(storageKey);
    } catch {
      setFeedback("No pudimos borrar la sesión guardada. Intenta cerrar sesión otra vez.");
      return;
    }
    try {
      await client.logout();
    } catch {
      /* Stored copy is already removed. */
    } finally {
      client.setToken(null);
      token.current = null;
      if (isMounted()) setStatus("login");
    }
  };
  const theme = useMemo(
    () => ({
      panel: { backgroundColor: palette.surface, borderColor: palette.border },
      button: { backgroundColor: palette.primary },
      neutral: { borderColor: palette.borderStrong, borderWidth: 1 },
    }),
    [palette],
  );
  return (
    <View style={[styles.page, { backgroundColor: palette.background }]}>
      <View style={styles.top}>
        <Pressable style={[styles.back, theme.neutral]} accessibilityRole="button" onPress={onBack}>
          <Text>Volver</Text>
        </Pressable>
        <Text accessibilityRole="header" style={styles.title}>
          Restaurante
        </Text>
      </View>
      {status === "ready" ? (
        <>
          {drafting ? (
            <RestaurantDraftScreen
              client={drafts}
              onBack={(notice) => {
                setDrafting(false);
                setOrdersKey((value) => value + 1);
                setDraftSaved(Boolean(notice));
                setFeedback(notice ?? "");
              }}
            />
          ) : (
            <>
              <Pressable
                style={[styles.back, theme.button]}
                accessibilityRole="button"
                onPress={() => {
                  setFeedback("");
                  setDraftSaved(false);
                  setDrafting(true);
                }}
              >
                <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>Nuevo domicilio</Text>
              </Pressable>
              {draftSaved ? (
                <View style={[styles.card, theme.panel]}>
                  <Text>
                    Para publicar, elige en el mapa el punto de entrega, cotiza la tarifa y confirma
                    el aviso al cliente desde el portal web del restaurante.
                  </Text>
                  {webOrigin ? (
                    <Pressable
                      style={[styles.back, theme.neutral]}
                      accessibilityRole="link"
                      onPress={() => void Linking.openURL(`${webOrigin}/restaurante`)}
                    >
                      <Text>Publicar en el portal web</Text>
                    </Pressable>
                  ) : (
                    <Text>El enlace al portal web no está configurado en esta versión.</Text>
                  )}
                </View>
              ) : null}
              <RestaurantOrdersScreen key={ordersKey} client={orders} />
            </>
          )}
          {showNotices ? <NoticeCenter load={notices} /> : null}
          <View style={styles.top}>
            <Pressable
              style={[styles.back, theme.neutral]}
              accessibilityRole="button"
              onPress={() => {
                setShowNotices((v) => !v);
              }}
            >
              <Text>Notificaciones</Text>
            </Pressable>
            <Pressable
              style={[styles.back, theme.neutral]}
              accessibilityRole="button"
              onPress={() => void signOut()}
            >
              <Text>Cerrar sesión</Text>
            </Pressable>
          </View>
          {feedback ? <Text accessibilityLiveRegion="polite">{feedback}</Text> : null}
        </>
      ) : (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.inner}>
          <View style={[styles.card, theme.panel]}>
            {status === "checking" ? <Text>Comprobando tu sesión…</Text> : null}
            {status === "offline" ? (
              <>
                <Text>No pudimos verificar la sesión sin conexión.</Text>
                <Pressable
                  accessibilityRole="button"
                  style={[styles.back, theme.neutral]}
                  onPress={() => void restore()}
                >
                  <Text>Reintentar</Text>
                </Pressable>
              </>
            ) : null}
            {status === "login" ? (
              <>
                <Text style={{ color: palette.muted }}>Accede para consultar tus pedidos.</Text>
                <TextInput
                  style={[styles.input, theme.neutral]}
                  accessibilityLabel="Correo o teléfono"
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="email-address"
                  placeholder="Correo o teléfono"
                  value={identifier}
                  onChangeText={setIdentifier}
                />
                <TextInput
                  style={[styles.input, theme.neutral]}
                  accessibilityLabel="Contraseña"
                  secureTextEntry
                  placeholder="Contraseña"
                  value={password}
                  onChangeText={setPassword}
                />
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || !identifier.trim() || !password }}
                  disabled={busy || !identifier.trim() || !password}
                  style={[
                    styles.back,
                    theme.button,
                    { opacity: busy || !identifier.trim() || !password ? 0.65 : 1 },
                  ]}
                  onPress={() => void submit()}
                >
                  <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>
                    {busy ? "Comprobando…" : "Iniciar sesión"}
                  </Text>
                </Pressable>
                {feedback ? (
                  <Text accessibilityLiveRegion="polite" style={{ color: palette.errorText }}>
                    {feedback}
                  </Text>
                ) : null}
              </>
            ) : null}
          </View>
        </ScrollView>
      )}
    </View>
  );
}
const styles = StyleSheet.create({
  page: { flex: 1, paddingHorizontal: 12, paddingBottom: 12, gap: 12 },
  top: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, paddingTop: 10 },
  title: { fontSize: 21, fontFamily: "DomigooMontserratBold" },
  back: {
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
    minHeight: 44,
  },
  inner: { paddingVertical: 12 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12 },
});
