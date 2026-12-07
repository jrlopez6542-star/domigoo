import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { restaurantDraftHandoffUrl } from "../config/draft-handoff";
import { CourierApiClient } from "../api/client";
import { RestaurantOrdersClient, RestaurantOrdersError } from "../api/restaurant-orders";
import { RestaurantDraftsClient } from "../api/restaurant-drafts";
import { RestaurantOnboardingClient } from "../api/restaurant-onboarding";
import { RestaurantDraftScreen } from "./restaurant-draft";
import { RestaurantRegisterScreen } from "./restaurant-register";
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
  const [onboarding] = useState(
    () =>
      new RestaurantOnboardingClient(apiOrigin, undefined, {
        allowPrivateLab: apiOrigin === "http://127.0.0.1:18101",
      }),
  );
  const [registering, setRegistering] = useState<null | {
    resume?: { token: string; draft: { restaurantId: string; branchId: string } | null };
  }>(null);
  const [pendingDraft, setPendingDraft] = useState<{
    restaurantId: string;
    branchId: string;
  } | null>(null);
  const [showRecovery, setShowRecovery] = useState(false);
  const unlinked = useRef<string | null>(null);
  const [canRegisterWithSession, setCanRegisterWithSession] = useState(false);
  const [drafting, setDrafting] = useState(false);
  const [draftSaved, setDraftSaved] = useState(false);
  const [savedDraftId, setSavedDraftId] = useState<string | null>(null);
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
  useEffect(() => {
    if (status !== "ready" || token.current === null) return;
    let alive = true;
    onboarding
      .pendingDraft(token.current)
      .then((draft) => {
        if (alive) setPendingDraft(draft);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [status, onboarding]);

  const enterWithToken = async (sessionToken: string) => {
    token.current = sessionToken;
    client.setToken(sessionToken);
    await SecureStore.setItemAsync(storageKey, sessionToken);
    setRegistering(null);
    unlinked.current = null;
    setCanRegisterWithSession(false);
    await restore();
  };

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
      try {
        await orders.list();
      } catch (listError) {
        if (invalidSession(listError) && isMounted()) {
          // Cuenta válida sin restaurante: se ofrece registrarlo con esta misma sesión.
          unlinked.current = identity.token;
          client.setToken(identity.token);
          token.current = null;
          setPassword("");
          setCanRegisterWithSession(true);
          setFeedback("Esta cuenta aún no tiene un restaurante registrado.");
          return;
        }
        throw listError;
      }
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
    // El aviso del borrador pertenece a la sesión; no debe aparecer en el login siguiente.
    setFeedback("");
    setDraftSaved(false);
    setSavedDraftId(null);
    setDrafting(false);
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
  if (registering) {
    return (
      <View style={[styles.page, { backgroundColor: palette.background }]}>
        <RestaurantRegisterScreen
          client={onboarding}
          webOrigin={webOrigin}
          {...(registering.resume ? { resume: registering.resume } : {})}
          onSession={enterWithToken}
          onBack={() => {
            setRegistering(null);
            void restore();
          }}
        />
      </View>
    );
  }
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
        drafting ? (
          <>
            <RestaurantDraftScreen
              client={drafts}
              onBack={(notice, draftId) => {
                setDrafting(false);
                setOrdersKey((value) => value + 1);
                setDraftSaved(Boolean(notice));
                setSavedDraftId(draftId ?? null);
                setFeedback(notice ?? "");
              }}
            />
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
          // Todo el contenido con sesión se desplaza junto: a 360 dp la cabecera y una barra fija
          // dejaban muy poco espacio para la lista de pedidos.
          <ScrollView
            style={styles.scroll}
            contentContainerStyle={styles.scrollInner}
            keyboardShouldPersistTaps="handled"
          >
            {pendingDraft ? (
              <View style={[styles.card, theme.panel]}>
                <Text>
                  Tu restaurante está en borrador. Completa el horario y envíalo a revisión.
                </Text>
                <Pressable
                  style={[styles.back, theme.button]}
                  accessibilityRole="button"
                  onPress={() => {
                    if (token.current !== null) {
                      setRegistering({ resume: { token: token.current, draft: pendingDraft } });
                    }
                  }}
                >
                  <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>
                    Completar registro
                  </Text>
                </Pressable>
              </View>
            ) : null}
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
                    onPress={() =>
                      void Linking.openURL(restaurantDraftHandoffUrl(webOrigin, savedDraftId))
                    }
                  >
                    <Text>Publicar en el portal web</Text>
                  </Pressable>
                ) : (
                  <Text>El enlace al portal web no está configurado en esta versión.</Text>
                )}
              </View>
            ) : null}
            {feedback ? <Text accessibilityLiveRegion="polite">{feedback}</Text> : null}
            <RestaurantOrdersScreen key={ordersKey} client={orders} />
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
          </ScrollView>
        )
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
                {canRegisterWithSession ? (
                  <Pressable
                    accessibilityRole="button"
                    style={[styles.back, theme.button]}
                    onPress={() => {
                      if (unlinked.current !== null) {
                        setRegistering({ resume: { token: unlinked.current, draft: null } });
                      }
                    }}
                  >
                    <Text style={{ color: palette.onPrimary, fontWeight: "700" }}>
                      Registrar un restaurante con esta cuenta
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  style={[styles.back, theme.neutral]}
                  onPress={() => {
                    setFeedback("");
                    setRegistering({});
                  }}
                >
                  <Text>Crear cuenta de restaurante</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ expanded: showRecovery }}
                  style={styles.back}
                  onPress={() => {
                    setShowRecovery((value) => !value);
                  }}
                >
                  <Text style={{ textDecorationLine: "underline" }}>¿Olvidaste tu contraseña?</Text>
                </Pressable>
                {showRecovery ? (
                  <Text style={{ color: palette.muted }}>
                    Escríbele al equipo de DOMIGOO desde el correo o celular de tu cuenta. Por
                    seguridad un administrador verifica tu identidad y te entrega una contraseña
                    temporal; al entrar deberás cambiarla. DOMIGOO nunca te pedirá la contraseña.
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
  // La lista de pedidos crece; sin desplazamiento la barra inferior quedaba fuera de pantalla a 360 dp.
  scroll: { flex: 1 },
  scrollInner: { gap: 12, paddingBottom: 4 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12 },
});
