import * as Location from "expo-location";
import { useMemo, useRef, useState } from "react";
import { Linking, Pressable, ScrollView, StyleSheet, View } from "react-native";
import {
  buildRestaurantRegisterPayload,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  insideTocancipa,
  ONBOARDING_MESSAGES,
  OnboardingError,
  restaurantRegistrationDocuments,
  siteProblems,
  type RestaurantOnboardingClient,
  type SiteInput,
} from "../api/restaurant-onboarding";
import { Text, TextInput, useDesign } from "../ui/design";

type Step = "account" | "site" | "hours" | "review" | "sent";
const WEEKDAYS = [
  { day: 1, label: "Lun" },
  { day: 2, label: "Mar" },
  { day: 3, label: "Mié" },
  { day: 4, label: "Jue" },
  { day: 5, label: "Vie" },
  { day: 6, label: "Sáb" },
  { day: 7, label: "Dom" },
] as const;
const FIELD_LABELS: Record<string, string> = {
  legalName: "Razón social",
  tradeName: "Nombre comercial",
  nit: "NIT",
  email: "Correo del restaurante",
  phoneE164: "Teléfono del restaurante",
  establishmentName: "Nombre del establecimiento",
  branchName: "Nombre de la sucursal",
  addressLine: "Dirección de la sucursal",
  location: "Ubicación del local en Tocancipá",
};
const EMPTY_SITE: SiteInput = {
  legalName: "",
  tradeName: "",
  nit: "",
  email: "",
  phoneE164: "",
  establishmentName: "",
  branchName: "",
  addressLine: "",
  longitude: null,
  latitude: null,
};

function message(error: unknown): string {
  return error instanceof OnboardingError
    ? ONBOARDING_MESSAGES[error.kind]
    : ONBOARDING_MESSAGES.unavailable;
}

/**
 * Registro nativo de restaurante: cuenta y aceptaciones, sucursal en Tocancipá con la ubicación del
 * local, horario y envío a revisión. El portal web sigue disponible como alternativa.
 */
export function RestaurantRegisterScreen({
  client,
  webOrigin,
  resume,
  onSession,
  onBack,
}: {
  client: RestaurantOnboardingClient;
  webOrigin: string | null;
  /** Sesión abierta y, si existe, restaurante propio aún en borrador. */
  resume?: { token: string; draft: { restaurantId: string; branchId: string } | null };
  onSession: (token: string) => Promise<void> | void;
  onBack: () => void;
}) {
  const { palette } = useDesign();
  const token = useRef<string | null>(resume?.token ?? null);
  const ids = useRef(resume?.draft ?? null);
  const busyRef = useRef(false);
  const [step, setStep] = useState<Step>(resume ? (resume.draft ? "hours" : "site") : "account");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [terms, setTerms] = useState(false);
  const [privacy, setPrivacy] = useState(false);
  const [transfer, setTransfer] = useState(false);
  const [site, setSite] = useState<SiteInput>(EMPTY_SITE);
  const [problems, setProblems] = useState<string[]>([]);
  const [locationNote, setLocationNote] = useState("");
  const [weekdays, setWeekdays] = useState<number[]>([]);
  const [opens, setOpens] = useState("");
  const [closes, setCloses] = useState("");

  const theme = useMemo(
    () => ({
      panel: { backgroundColor: palette.surface, borderColor: palette.border },
      primary: { backgroundColor: palette.primary },
      neutral: { borderColor: palette.borderStrong, borderWidth: 1 },
      selected: { backgroundColor: palette.accentBackground },
    }),
    [palette],
  );

  async function run(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError("");
    try {
      await action();
    } catch (failure) {
      setError(message(failure));
      if (failure instanceof OnboardingError && failure.kind === "legal-outdated") {
        setTerms(false);
        setPrivacy(false);
        setTransfer(false);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  const createAccount = () =>
    run(async () => {
      const documents = restaurantRegistrationDocuments(await client.currentDocuments());
      const payload = buildRestaurantRegisterPayload({
        identifier,
        password,
        consents: {
          termsAccepted: terms,
          privacyAccepted: privacy,
          internationalTransmissionAccepted: transfer,
        },
        documents,
      });
      token.current = await client.register(payload);
      setPassword("");
      setStep("site");
    });

  const takeCurrentLocation = () =>
    run(async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (permission.status !== Location.PermissionStatus.GRANTED) {
        setLocationNote("Sin permiso de ubicación no podemos ubicar la sucursal desde la app.");
        return;
      }
      const position = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.High,
      });
      const { longitude, latitude, accuracy } = position.coords;
      if (!insideTocancipa(longitude, latitude)) {
        setSite((value) => ({ ...value, longitude: null, latitude: null }));
        setLocationNote(ONBOARDING_MESSAGES["outside-area"]);
        return;
      }
      setSite((value) => ({ ...value, longitude, latitude }));
      setLocationNote(
        `Ubicación del local tomada${typeof accuracy === "number" ? ` (precisión aprox. ${String(Math.round(accuracy))} m)` : ""}.`,
      );
    });

  const saveSite = () =>
    run(async () => {
      const found = siteProblems(site);
      setProblems(found);
      if (found.length > 0 || token.current === null) throw new OnboardingError("invalid");
      ids.current = await client.createSite(token.current, site);
      setStep("hours");
    });

  const saveHours = () =>
    run(async () => {
      if (token.current === null || ids.current === null) throw new OnboardingError("access");
      await client.saveHours(token.current, ids.current.branchId, { weekdays, opens, closes });
      await client.activateBranch(token.current, ids.current.branchId);
      setStep("review");
    });

  const submit = () =>
    run(async () => {
      if (token.current === null || ids.current === null) throw new OnboardingError("access");
      await client.submit(token.current, ids.current.restaurantId);
      setStep("sent");
    });

  const check = (label: string, value: boolean, set: (next: boolean) => void, detail?: string) => (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked: value }}
      onPress={() => {
        set(!value);
      }}
      style={[styles.check, theme.neutral, value && theme.selected]}
    >
      <Text style={styles.box}>{value ? "☑" : "☐"}</Text>
      <View style={{ flex: 1 }}>
        <Text>{label}</Text>
        {detail ? <Text style={{ color: palette.muted, fontSize: 13 }}>{detail}</Text> : null}
      </View>
    </Pressable>
  );
  const field = (key: keyof SiteInput, props: Record<string, unknown> = {}) => (
    <View key={key} style={{ gap: 4 }}>
      <Text style={{ fontWeight: "600" }}>{FIELD_LABELS[key]}</Text>
      <TextInput
        accessibilityLabel={FIELD_LABELS[key]}
        style={[
          styles.input,
          theme.neutral,
          problems.includes(key) && { borderColor: palette.errorText },
        ]}
        value={String(site[key] ?? "")}
        onChangeText={(text: string) => {
          setSite((value) => ({ ...value, [key]: text }));
        }}
        {...props}
      />
    </View>
  );
  const button = (title: string, onPress: () => void, enabled = true, primary = true) => (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: busy || !enabled }}
      disabled={busy || !enabled}
      onPress={onPress}
      style={[
        styles.button,
        primary ? theme.primary : theme.neutral,
        { opacity: busy || !enabled ? 0.6 : 1 },
      ]}
    >
      <Text style={primary ? { color: palette.onPrimary, fontWeight: "700" } : undefined}>
        {title}
      </Text>
    </Pressable>
  );
  const legalLink = (title: string, path: string) =>
    webOrigin ? (
      <Pressable
        key={path}
        accessibilityRole="link"
        onPress={() => void Linking.openURL(`${webOrigin}${path}`)}
        style={styles.link}
      >
        <Text style={{ textDecorationLine: "underline" }}>{title}</Text>
      </Pressable>
    ) : null;

  return (
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.inner}>
      <View style={[styles.card, theme.panel]}>
        <Text accessibilityRole="header" style={styles.title}>
          {step === "sent" ? "Registro enviado" : "Registrar mi restaurante"}
        </Text>
        {error ? (
          <Text accessibilityRole="alert" style={{ color: palette.errorText }}>
            {error}
          </Text>
        ) : null}

        {step === "account" ? (
          <>
            <Text style={{ color: palette.muted }}>
              Paso 1 de 4 · Cuenta del responsable del restaurante.
            </Text>
            <TextInput
              accessibilityLabel="Correo o celular"
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="email-address"
              placeholder="Correo o celular"
              style={[styles.input, theme.neutral]}
              value={identifier}
              onChangeText={setIdentifier}
            />
            <TextInput
              accessibilityLabel="Contraseña (mínimo 12 caracteres)"
              secureTextEntry
              placeholder="Contraseña (mínimo 12 caracteres)"
              style={[styles.input, theme.neutral]}
              value={password}
              onChangeText={setPassword}
            />
            {check(
              "Acepto los Términos para Restaurantes de DOMIGOO.",
              terms,
              setTerms,
              "(Obligatorio)",
            )}
            {check(
              "Autorizo el tratamiento de mis datos personales según la autorización vigente.",
              privacy,
              setPrivacy,
              "(Obligatorio)",
            )}
            {check(
              INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
              transfer,
              setTransfer,
              "(Obligatorio)",
            )}
            <View style={styles.row}>
              {legalLink("Términos para Restaurantes", "/legal/restaurantes")}
              {legalLink("Autorización de datos", "/legal/autorizacion")}
              {legalLink("Política de privacidad", "/privacidad")}
            </View>
            {button(
              busy ? "Creando cuenta…" : "Crear cuenta",
              () => void createAccount(),
              Boolean(identifier.trim() && password && terms && privacy && transfer),
            )}
          </>
        ) : null}

        {step === "site" ? (
          <>
            <Text style={{ color: palette.muted }}>
              Paso 2 de 4 · Restaurante y sucursal. Solo atendemos sucursales en Tocancipá.
            </Text>
            {field("legalName")}
            {field("tradeName")}
            {field("nit", { keyboardType: "number-pad", maxLength: 14 })}
            {field("email", { keyboardType: "email-address", autoCapitalize: "none" })}
            {field("phoneE164", { keyboardType: "phone-pad", maxLength: 16 })}
            {field("establishmentName")}
            {field("branchName")}
            {field("addressLine")}
            <Text style={{ fontWeight: "600" }}>{FIELD_LABELS["location"]}</Text>
            <Text style={{ color: palette.muted }}>
              Toma la ubicación estando en el local; se usa como punto de recogida.
            </Text>
            {button(
              "Usar la ubicación actual del local",
              () => void takeCurrentLocation(),
              true,
              false,
            )}
            {locationNote ? <Text accessibilityLiveRegion="polite">{locationNote}</Text> : null}
            {problems.length > 0 ? (
              <Text style={{ color: palette.errorText }}>
                Revisa: {problems.map((key) => FIELD_LABELS[key] ?? key).join(", ")}.
              </Text>
            ) : null}
            {button(busy ? "Guardando…" : "Guardar restaurante y sucursal", () => void saveSite())}
          </>
        ) : null}

        {step === "hours" ? (
          <>
            <Text style={{ color: palette.muted }}>Paso 3 de 4 · Horario de atención.</Text>
            <View style={styles.row}>
              {WEEKDAYS.map(({ day, label }) => {
                const on = weekdays.includes(day);
                return (
                  <Pressable
                    key={day}
                    accessibilityRole="checkbox"
                    accessibilityLabel={label}
                    accessibilityState={{ checked: on }}
                    onPress={() => {
                      setWeekdays((value) =>
                        on ? value.filter((item) => item !== day) : [...value, day],
                      );
                    }}
                    style={[styles.day, theme.neutral, on && theme.selected]}
                  >
                    <Text style={{ fontWeight: on ? "700" : "400" }}>{label}</Text>
                  </Pressable>
                );
              })}
            </View>
            <View style={styles.row}>
              <TextInput
                accessibilityLabel="Abre (HH:MM)"
                placeholder="Abre 08:00"
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                style={[styles.input, styles.half, theme.neutral]}
                value={opens}
                onChangeText={setOpens}
              />
              <TextInput
                accessibilityLabel="Cierra (HH:MM)"
                placeholder="Cierra 20:00"
                keyboardType="numbers-and-punctuation"
                maxLength={5}
                style={[styles.input, styles.half, theme.neutral]}
                value={closes}
                onChangeText={setCloses}
              />
            </View>
            {button(
              busy ? "Guardando…" : "Guardar horario",
              () => void saveHours(),
              weekdays.length > 0,
            )}
          </>
        ) : null}

        {step === "review" ? (
          <>
            <Text style={{ color: palette.muted }}>Paso 4 de 4 · Enviar a revisión.</Text>
            <Text>
              DOMIGOO revisará los datos del restaurante antes de activarlo. Mientras tanto no
              podrás publicar domicilios.
            </Text>
            {button(busy ? "Enviando…" : "Enviar a revisión", () => void submit())}
          </>
        ) : null}

        {step === "sent" ? (
          <>
            <Text>
              Tu restaurante quedó en revisión. Te avisaremos cuando DOMIGOO lo active. Puedes
              entrar a tu área de restaurante para seguir el estado.
            </Text>
            {button("Ir a mi área de restaurante", () => {
              if (token.current !== null) void onSession(token.current);
            })}
          </>
        ) : null}

        {step !== "sent" ? (
          <>
            {webOrigin ? (
              <Pressable
                accessibilityRole="link"
                onPress={() => void Linking.openURL(`${webOrigin}/restaurante?modo=registro`)}
                style={styles.link}
              >
                <Text style={{ textDecorationLine: "underline" }}>
                  Prefiero registrarme en el portal web
                </Text>
              </Pressable>
            ) : null}
            {button("Volver", onBack, !busy, false)}
          </>
        ) : null}
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  inner: { paddingVertical: 12 },
  card: { borderRadius: 16, borderWidth: 1, padding: 16, gap: 12 },
  title: { fontSize: 20, fontFamily: "DomigooMontserratBold" },
  input: { minHeight: 44, paddingHorizontal: 12, borderRadius: 12 },
  half: { flexGrow: 1, flexBasis: 120 },
  button: {
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  check: {
    flexDirection: "row",
    gap: 10,
    alignItems: "flex-start",
    padding: 10,
    borderRadius: 12,
    minHeight: 44,
  },
  box: { fontSize: 20, lineHeight: 22 },
  row: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  day: {
    minWidth: 52,
    minHeight: 44,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  link: { minHeight: 44, justifyContent: "center" },
});
