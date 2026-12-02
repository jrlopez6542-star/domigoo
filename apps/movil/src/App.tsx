import { BRAND_COLORS, BRAND_IDENTITY, BRAND_RADII } from "@domigoo/brand";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useState } from "react";
import {
  Button,
  Linking,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  buildCourierRegistrationDocuments,
  canSubmitCourierRegistration,
  CourierApiClient,
  CourierApiError,
  INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  MOBILE_GEO_ALREADY_REVOKED_MESSAGE,
  MOBILE_REGISTRATION_DOCS_LOAD_ERROR,
  MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
  openLegalDocument,
  OutdatedLegalDocumentsError,
  sanitizeMobileMessage,
  validateCourierRegistrationForm,
  type CurrentLegalDocument,
  type LegalDocumentLinkKey,
} from "./api/client.js";
import {
  initialCourierState,
  nextScreenAfterLogin,
  sanitizeOfferForDisplay,
  sanitizeOrderForDisplay,
  screenForOrderStatus,
  type CourierMachineState,
} from "./state/courier-machine.js";

const API_URL = process.env["EXPO_PUBLIC_API_URL"] ?? "http://127.0.0.1:3001";

export default function App() {
  const [client] = useState(() => new CourierApiClient(API_URL));
  const [state, setState] = useState<CourierMachineState>(initialCourierState);
  const [showHome, setShowHome] = useState(true);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [homeNotice, setHomeNotice] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [internationalTransmissionAccepted, setInternationalTransmissionAccepted] = useState(false);
  const [sensitiveDataAccepted, setSensitiveDataAccepted] = useState(false);
  const [marketingAccepted, setMarketingAccepted] = useState(false);
  const [legalDocs, setLegalDocs] = useState<CurrentLegalDocument[]>([]);
  const [loadingLegalDocs, setLoadingLegalDocs] = useState(false);
  const [legalDocsError, setLegalDocsError] = useState("");
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const [pinDigits, setPinDigits] = useState("");
  const [geoConsentBox, setGeoConsentBox] = useState(false);
  const [geoDocument, setGeoDocument] = useState<CurrentLegalDocument | null>(null);
  const [loadingGeoDoc, setLoadingGeoDoc] = useState(false);
  const [geoDocError, setGeoDocError] = useState("");
  const [feedback, setFeedback] = useState("");

  const resetRegistrationConsents = useCallback(() => {
    setTermsAccepted(false);
    setPrivacyAccepted(false);
    setInternationalTransmissionAccepted(false);
    setSensitiveDataAccepted(false);
    setMarketingAccepted(false);
  }, []);

  const loadLegalDocuments = useCallback(async () => {
    setLoadingLegalDocs(true);
    setLegalDocsError("");
    try {
      const docs = await client.getCurrentLegalDocuments();
      setLegalDocs(docs);
      if (buildCourierRegistrationDocuments(docs) === null) {
        setLegalDocsError(MOBILE_REGISTRATION_DOCS_LOAD_ERROR);
      }
    } catch {
      setLegalDocs([]);
      setLegalDocsError(MOBILE_REGISTRATION_DOCS_LOAD_ERROR);
    } finally {
      setLoadingLegalDocs(false);
    }
  }, [client]);

  const loadGeoDocument = useCallback(async () => {
    setLoadingGeoDoc(true);
    setGeoDocError("");
    try {
      const docs = await client.getCurrentLegalDocuments();
      const found = docs.find((doc) => doc.kind === "GEOLOCATION_CONSENT") ?? null;
      setGeoDocument(found);
      if (found === null) {
        setGeoDocError(
          "No pudimos cargar la versión vigente del Consentimiento de geolocalización. Intenta de nuevo.",
        );
      }
    } catch {
      setGeoDocument(null);
      setGeoDocError(
        "No pudimos cargar la versión vigente del Consentimiento de geolocalización. Intenta de nuevo.",
      );
    } finally {
      setLoadingGeoDoc(false);
    }
  }, [client]);

  useEffect(() => {
    if (state.screen !== "LOGIN" || showHome || authMode !== "register") {
      return;
    }
    void loadLegalDocuments();
  }, [state.screen, showHome, authMode, loadLegalDocuments]);

  useEffect(() => {
    if (state.screen !== "GEOLOCATION_CONSENT") {
      return;
    }
    void loadGeoDocument();
  }, [state.screen, loadGeoDocument]);

  const registrationDocuments = buildCourierRegistrationDocuments(legalDocs);
  const termsDoc = legalDocs.find((doc) => doc.kind === "TERMS") ?? null;
  const privacyDoc = legalDocs.find((doc) => doc.kind === "PRIVACY_NOTICE") ?? null;
  const sensitiveDoc = legalDocs.find((doc) => doc.kind === "DOCUMENT_PROCESSING") ?? null;
  const registrationFormState = {
    identifier: phone,
    password,
    termsAccepted,
    privacyAccepted,
    internationalTransmissionAccepted,
    sensitiveDataAccepted,
    hasRequiredDocuments: registrationDocuments !== null,
    loadingDocuments: loadingLegalDocs,
    submitting: submittingAuth,
  };
  const canSubmitRegister = canSubmitCourierRegistration(registrationFormState);

  async function onLogin() {
    setFeedback("");
    setSubmittingAuth(true);
    try {
      await client.login(phone, password);
      setPassword("");
      setState((prev) => ({
        ...prev,
        screen: prev.hasGeolocationConsent
          ? nextScreenAfterLogin(prev.hasProfile)
          : "GEOLOCATION_CONSENT",
      }));
    } catch (err) {
      setFeedback(
        sanitizeMobileMessage(
          err instanceof Error ? err.message : "",
          "No se pudo iniciar sesión. Verifica tus datos e inténtalo de nuevo.",
        ),
      );
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function onRegister() {
    setFeedback("");
    const validation = validateCourierRegistrationForm(registrationFormState);
    if (!validation.ok) {
      setFeedback(validation.message);
      return;
    }
    if (registrationDocuments === null) {
      setFeedback(MOBILE_REGISTRATION_DOCS_LOAD_ERROR);
      return;
    }
    setSubmittingAuth(true);
    try {
      await client.registerCourier({
        identifier: phone,
        password,
        consents: {
          termsAccepted,
          privacyAccepted,
          internationalTransmissionAccepted,
          sensitiveDataAccepted,
          marketingAccepted,
          documents: registrationDocuments,
        },
      });
      setPassword("");
      resetRegistrationConsents();
      setState((prev) => ({
        ...prev,
        screen: prev.hasGeolocationConsent
          ? nextScreenAfterLogin(prev.hasProfile)
          : "GEOLOCATION_CONSENT",
      }));
    } catch (err) {
      if (err instanceof OutdatedLegalDocumentsError) {
        if (err.currentDocuments.length > 0) {
          setLegalDocs(err.currentDocuments);
          if (buildCourierRegistrationDocuments(err.currentDocuments) !== null) {
            setLegalDocsError("");
          }
        } else {
          void loadLegalDocuments();
        }
        resetRegistrationConsents();
        setFeedback(err.message);
        return;
      }
      setFeedback(
        sanitizeMobileMessage(
          err instanceof Error ? err.message : "",
          MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
        ),
      );
    } finally {
      setSubmittingAuth(false);
    }
  }

  async function onOpenLegalDocument(key: LegalDocumentLinkKey) {
    try {
      await openLegalDocument(key, (url) => Linking.openURL(url));
    } catch {
      setFeedback("No pudimos abrir el documento legal en este momento. Intenta de nuevo.");
    }
  }

  async function onAllowGeolocation() {
    setFeedback("");
    if (loadingGeoDoc || geoDocument === null) {
      setFeedback(
        "Debes consultar primero la versión vigente del Consentimiento de geolocalización.",
      );
      return;
    }
    if (!geoConsentBox) {
      setFeedback("Debes marcar la autorización de ubicación antes de permitirla.");
      return;
    }
    try {
      const { consentId } = await client.grantGeolocationConsent(geoDocument.id);
      setState((prev) => ({
        ...prev,
        hasGeolocationConsent: true,
        geolocationConsentId: consentId,
        screen: nextScreenAfterLogin(prev.hasProfile),
      }));
    } catch (err) {
      if (err instanceof OutdatedLegalDocumentsError) {
        const refreshedGeo =
          err.currentDocuments.find((doc) => doc.kind === "GEOLOCATION_CONSENT") ?? null;
        if (refreshedGeo !== null) {
          setGeoDocument(refreshedGeo);
        } else {
          void loadGeoDocument();
        }
        setGeoConsentBox(false);
        setFeedback(err.message);
        return;
      }
      setFeedback(
        err instanceof Error
          ? err.message
          : "No se pudo registrar el Consentimiento de geolocalización",
      );
    }
  }

  function onDeclineGeolocation() {
    setGeoConsentBox(false);
    setState((prev) => ({
      ...prev,
      hasGeolocationConsent: false,
      available: false,
      screen: "AVAILABILITY",
    }));
    setFeedback(
      "Permiso de ubicación omitido. Puedes usar tu cuenta, pero sin activar turnos ni recibir entregas.",
    );
  }

  async function onRevokeGeolocation() {
    setFeedback("");
    try {
      if (state.geolocationConsentId) {
        await client.revokeGeolocationConsent(state.geolocationConsentId);
      }
      if (state.available) {
        await client.setAvailability("OFFLINE").catch(() => undefined);
      }
      setGeoConsentBox(false);
      setState((prev) => ({
        ...prev,
        hasGeolocationConsent: false,
        geolocationConsentId: null,
        available: false,
      }));
      setFeedback(
        "Ubicación desactivada. DOMIGOO dejó de recibir la ubicación de este dispositivo. Los datos ya recogidos se conservarán solo durante los plazos de la Política de Tratamiento de Datos.",
      );
    } catch (err) {
      if (err instanceof CourierApiError && err.status === 404) {
        if (state.available) {
          await client.setAvailability("OFFLINE").catch(() => undefined);
        }
        setGeoConsentBox(false);
        setState((prev) => ({
          ...prev,
          hasGeolocationConsent: false,
          geolocationConsentId: null,
          available: false,
        }));
        setFeedback(MOBILE_GEO_ALREADY_REVOKED_MESSAGE);
        return;
      }
      setFeedback(err instanceof Error ? err.message : "No se pudo revocar la ubicación");
    }
  }

  async function onToggleAvailable(next: boolean) {
    setFeedback("");
    if (next && !state.hasGeolocationConsent) {
      setState((prev) => ({ ...prev, screen: "GEOLOCATION_CONSENT" }));
      return;
    }
    try {
      await client.setAvailability(next ? "AVAILABLE" : "OFFLINE");
      setState((prev) => ({ ...prev, available: next }));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "No se pudo cambiar la disponibilidad");
    }
  }

  async function onSubmitPin(kind: "pickup" | "delivery") {
    if (!state.order) return;
    const submitted = pinDigits;
    setPinDigits("");
    setFeedback("");
    try {
      const res =
        kind === "pickup"
          ? await client.submitPickupPin(state.order.id, submitted)
          : await client.submitDeliveryPin(state.order.id, submitted);
      const nextStatus = res.status as NonNullable<CourierMachineState["order"]>["status"];
      setState((prev) => ({
        ...prev,
        order: prev.order ? { ...prev.order, status: nextStatus } : null,
        screen: screenForOrderStatus(nextStatus),
      }));
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : "PIN inválido");
    }
  }

  const displayOffer = state.offer ? sanitizeOfferForDisplay(state.offer) : null;
  const displayOrder = state.order ? sanitizeOrderForDisplay(state.order) : null;

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" backgroundColor={BRAND_COLORS.indigo} />
      <View style={styles.header}>
        <Text style={styles.wordmark}>
          <Text style={styles.wordmarkDomi}>DOMI</Text>
          <Text style={styles.wordmarkGoo}>GOO</Text>
        </Text>
        <Text style={styles.slogan}>{BRAND_IDENTITY.slogan}</Text>
        <Text style={styles.cityBadge}>{BRAND_IDENTITY.city}</Text>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        {state.available && state.hasGeolocationConsent ? (
          <Text style={styles.locationBadge}>Compartiendo ubicación en vivo</Text>
        ) : null}
        {feedback ? <Text style={styles.error}>{feedback}</Text> : null}

        {state.screen === "LOGIN" && showHome ? (
          <View style={styles.homeWrapper}>
            <View style={styles.homeCardsRow}>
              <Pressable
                style={styles.homeCard}
                accessibilityRole="button"
                accessibilityLabel="Pedir comida"
                onPress={() => {
                  setHomeNotice(
                    "Pide por WhatsApp directo a tu restaurante, consulta tarifas y revisa tu cuenta desde domigoo-web.vercel.app.",
                  );
                }}
              >
                <Text style={styles.homeCardBadge}>🍽</Text>
                <Text style={styles.homeCardTitle}>Pedir comida</Text>
              </Pressable>

              <Pressable
                style={styles.homeCard}
                accessibilityRole="button"
                accessibilityLabel="Seguir pedido"
                onPress={() => {
                  setHomeNotice(
                    "Para seguir un pedido con tu enlace o token público, abre domigoo-web.vercel.app/tracking/tu-codigo.",
                  );
                }}
              >
                <Text style={styles.homeCardBadge}>📍</Text>
                <Text style={styles.homeCardTitle}>Seguir pedido</Text>
              </Pressable>

              <Pressable
                style={styles.homeCard}
                accessibilityRole="button"
                accessibilityLabel="Soy domiciliario"
                onPress={() => {
                  setHomeNotice("");
                  setFeedback("");
                  setAuthMode("login");
                  setShowHome(false);
                }}
              >
                <Text style={styles.homeCardBadge}>🛵</Text>
                <Text style={styles.homeCardTitle}>Soy domiciliario</Text>
              </Pressable>
            </View>

            {homeNotice ? <Text style={styles.noticeBox}>{homeNotice}</Text> : null}

            <Pressable
              style={styles.pillButton}
              accessibilityRole="button"
              accessibilityLabel="Iniciar sesión"
              onPress={() => {
                setHomeNotice("");
                setFeedback("");
                setAuthMode("login");
                setShowHome(false);
              }}
            >
              <Text style={styles.pillButtonText}>Iniciar sesión</Text>
            </Pressable>

            <Pressable
              style={styles.secondaryLink}
              accessibilityRole="button"
              accessibilityLabel="Crear cuenta"
              onPress={() => {
                setHomeNotice("");
                setFeedback("");
                setAuthMode("register");
                setShowHome(false);
              }}
            >
              <Text style={styles.secondaryLinkText}>Crear cuenta</Text>
            </Pressable>
          </View>
        ) : null}

        {state.screen === "LOGIN" && !showHome ? (
          <View style={styles.card}>
            <View style={styles.authModeRow}>
              <Pressable
                style={[
                  styles.authModeButton,
                  authMode === "login" ? styles.authModeButtonActive : null,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: authMode === "login" }}
                onPress={() => {
                  setFeedback("");
                  setAuthMode("login");
                }}
              >
                <Text
                  style={[
                    styles.authModeButtonText,
                    authMode === "login" ? styles.authModeButtonTextActive : null,
                  ]}
                >
                  Iniciar sesión
                </Text>
              </Pressable>

              <Pressable
                style={[
                  styles.authModeButton,
                  authMode === "register" ? styles.authModeButtonActive : null,
                ]}
                accessibilityRole="button"
                accessibilityState={{ selected: authMode === "register" }}
                onPress={() => {
                  setFeedback("");
                  setAuthMode("register");
                }}
              >
                <Text
                  style={[
                    styles.authModeButtonText,
                    authMode === "register" ? styles.authModeButtonTextActive : null,
                  ]}
                >
                  Crear cuenta
                </Text>
              </Pressable>
            </View>

            <Text style={styles.sectionTitle}>
              {authMode === "login" ? "Ingreso de domiciliarios" : "Registro de domiciliarios"}
            </Text>
            <TextInput
              placeholder="Correo o teléfono (+57...)"
              placeholderTextColor={BRAND_COLORS.textMuted}
              value={phone}
              onChangeText={setPhone}
              style={styles.input}
            />
            <TextInput
              placeholder={
                authMode === "login" ? "Contraseña" : "Contraseña (mínimo 12 caracteres)"
              }
              placeholderTextColor={BRAND_COLORS.textMuted}
              secureTextEntry
              value={password}
              onChangeText={setPassword}
              style={styles.input}
            />

            {authMode === "register" ? (
              <View style={styles.consentsGroup} testID="register-consents">
                {loadingLegalDocs ? (
                  <Text style={styles.versionText}>
                    Cargando versiones vigentes de los documentos legales...
                  </Text>
                ) : null}
                {legalDocsError ? (
                  <View style={styles.retryRow}>
                    <Text style={styles.error}>{legalDocsError}</Text>
                    <Pressable
                      style={styles.secondaryLink}
                      accessibilityRole="button"
                      accessibilityLabel="Reintentar"
                      onPress={() => void loadLegalDocuments()}
                    >
                      <Text style={styles.secondaryLinkText}>Reintentar</Text>
                    </Pressable>
                  </View>
                ) : null}

                <View style={styles.consentBlock}>
                  <Pressable
                    testID="consent-terms"
                    style={styles.consentRow}
                    accessibilityRole="checkbox"
                    accessibilityLabel="Acepto los Términos y Condiciones de DOMIGOO. (Obligatorio)"
                    accessibilityState={{ checked: termsAccepted }}
                    onPress={() => {
                      setTermsAccepted((prev) => !prev);
                    }}
                  >
                    <View
                      style={[styles.checkboxBox, termsAccepted ? styles.checkboxBoxChecked : null]}
                    >
                      {termsAccepted ? <Text style={styles.checkboxMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.consentLabel}>
                      Acepto los Términos y Condiciones de DOMIGOO. (Obligatorio)
                      {termsDoc ? ` Versión vigente: ${termsDoc.version}` : ""}
                    </Text>
                  </Pressable>
                  <View style={styles.legalLinksRow}>
                    <Pressable
                      testID="legal-link-terms"
                      style={styles.legalLinkButton}
                      accessibilityRole="link"
                      accessibilityLabel="Leer Términos y Condiciones"
                      onPress={() => void onOpenLegalDocument("terms")}
                    >
                      <Text style={styles.legalLinkText}>Leer Términos y Condiciones</Text>
                    </Pressable>
                  </View>
                </View>

                <View style={styles.consentBlock}>
                  <Pressable
                    testID="consent-privacy"
                    style={styles.consentRow}
                    accessibilityRole="checkbox"
                    accessibilityLabel="Autorizo el Tratamiento de Datos Personales conforme a la Política de Privacidad. (Obligatorio)"
                    accessibilityState={{ checked: privacyAccepted }}
                    onPress={() => {
                      setPrivacyAccepted((prev) => !prev);
                    }}
                  >
                    <View
                      style={[
                        styles.checkboxBox,
                        privacyAccepted ? styles.checkboxBoxChecked : null,
                      ]}
                    >
                      {privacyAccepted ? <Text style={styles.checkboxMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.consentLabel}>
                      Autorizo el Tratamiento de Datos Personales conforme a la Política de
                      Privacidad. (Obligatorio)
                      {privacyDoc ? ` Versión vigente: ${privacyDoc.version}` : ""}
                    </Text>
                  </Pressable>
                  <View style={styles.legalLinksRow}>
                    <Pressable
                      testID="legal-link-privacy-authorization"
                      style={styles.legalLinkButton}
                      accessibilityRole="link"
                      accessibilityLabel="Leer Autorización de Tratamiento"
                      onPress={() => void onOpenLegalDocument("privacyAuthorization")}
                    >
                      <Text style={styles.legalLinkText}>Leer Autorización de Tratamiento</Text>
                    </Pressable>
                    <Pressable
                      testID="legal-link-privacy-policy"
                      style={styles.legalLinkButton}
                      accessibilityRole="link"
                      accessibilityLabel="Leer Política de Privacidad"
                      onPress={() => void onOpenLegalDocument("privacyPolicy")}
                    >
                      <Text style={styles.legalLinkText}>Leer Política de Privacidad</Text>
                    </Pressable>
                  </View>
                </View>

                <View style={styles.consentBlock}>
                  <Pressable
                    testID="consent-international-transmission"
                    style={styles.consentRow}
                    accessibilityRole="checkbox"
                    accessibilityLabel={`${INTERNATIONAL_TRANSMISSION_CONSENT_LABEL} ${INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL}`}
                    accessibilityState={{ checked: internationalTransmissionAccepted }}
                    onPress={() => {
                      setInternationalTransmissionAccepted((prev) => !prev);
                    }}
                  >
                    <View
                      style={[
                        styles.checkboxBox,
                        internationalTransmissionAccepted ? styles.checkboxBoxChecked : null,
                      ]}
                    >
                      {internationalTransmissionAccepted ? (
                        <Text style={styles.checkboxMark}>✓</Text>
                      ) : null}
                    </View>
                    <Text style={styles.consentLabel}>
                      {INTERNATIONAL_TRANSMISSION_CONSENT_LABEL}{" "}
                      {INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL}
                    </Text>
                  </Pressable>
                  <View style={styles.legalLinksRow}>
                    <Pressable
                      testID="legal-link-international-transmission"
                      style={styles.legalLinkButton}
                      accessibilityRole="link"
                      accessibilityLabel="Detalle en la Autorización de Tratamiento"
                      onPress={() => void onOpenLegalDocument("privacyAuthorization")}
                    >
                      <Text style={styles.legalLinkText}>
                        Detalle en la Autorización de Tratamiento
                      </Text>
                    </Pressable>
                  </View>
                </View>

                <View style={styles.consentBlock}>
                  <Pressable
                    testID="consent-sensitive-data"
                    style={styles.consentRow}
                    accessibilityRole="checkbox"
                    accessibilityLabel="Autorizo el tratamiento de mis documentos de verificación para la verificación de domiciliarios según los Términos de Domiciliarios. (Obligatorio)"
                    accessibilityState={{ checked: sensitiveDataAccepted }}
                    onPress={() => {
                      setSensitiveDataAccepted((prev) => !prev);
                    }}
                  >
                    <View
                      style={[
                        styles.checkboxBox,
                        sensitiveDataAccepted ? styles.checkboxBoxChecked : null,
                      ]}
                    >
                      {sensitiveDataAccepted ? <Text style={styles.checkboxMark}>✓</Text> : null}
                    </View>
                    <Text style={styles.consentLabel}>
                      Autorizo el tratamiento de mis documentos de verificación para la verificación
                      de domiciliarios según los Términos de Domiciliarios. (Obligatorio)
                      {sensitiveDoc ? ` Versión vigente: ${sensitiveDoc.version}` : ""}
                    </Text>
                  </Pressable>
                  <View style={styles.legalLinksRow}>
                    <Pressable
                      testID="legal-link-courier-terms"
                      style={styles.legalLinkButton}
                      accessibilityRole="link"
                      accessibilityLabel="Leer Términos de Domiciliarios"
                      onPress={() => void onOpenLegalDocument("courierTerms")}
                    >
                      <Text style={styles.legalLinkText}>Leer Términos de Domiciliarios</Text>
                    </Pressable>
                  </View>
                </View>

                <Pressable
                  testID="consent-marketing"
                  style={styles.consentRow}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: marketingAccepted }}
                  onPress={() => {
                    setMarketingAccepted((prev) => !prev);
                  }}
                >
                  <View
                    style={[
                      styles.checkboxBox,
                      marketingAccepted ? styles.checkboxBoxChecked : null,
                    ]}
                  >
                    {marketingAccepted ? <Text style={styles.checkboxMark}>✓</Text> : null}
                  </View>
                  <Text style={styles.consentLabel}>
                    Deseo recibir novedades y comunicaciones comerciales de DOMIGOO. (Opcional)
                  </Text>
                </Pressable>

                {!internationalTransmissionAccepted ? (
                  <Text style={styles.helperText}>
                    Marca todas las autorizaciones obligatorias, incluida la transmisión
                    internacional, para activar el registro.
                  </Text>
                ) : null}

                <Pressable
                  testID="register-submit-button"
                  style={[
                    styles.primaryButton,
                    !canSubmitRegister ? styles.primaryButtonDisabled : null,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canSubmitRegister }}
                  disabled={!canSubmitRegister}
                  onPress={() => void onRegister()}
                >
                  <Text style={styles.primaryButtonText}>
                    {submittingAuth ? "Creando cuenta..." : "Registrarme"}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <Pressable
                style={[styles.primaryButton, submittingAuth ? styles.primaryButtonDisabled : null]}
                accessibilityRole="button"
                accessibilityState={{ disabled: submittingAuth }}
                disabled={submittingAuth}
                onPress={() => void onLogin()}
              >
                <Text style={styles.primaryButtonText}>
                  {submittingAuth ? "Ingresando..." : "Entrar"}
                </Text>
              </Pressable>
            )}

            <Pressable
              style={styles.secondaryLink}
              accessibilityRole="button"
              onPress={() => {
                setFeedback("");
                setShowHome(true);
              }}
            >
              <Text style={styles.secondaryLinkText}>Volver al inicio</Text>
            </Pressable>
          </View>
        ) : null}

        {state.screen === "GEOLOCATION_CONSENT" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Compartir tu ubicación con DOMIGOO</Text>
            {geoDocument ? (
              <Text style={styles.versionText}>
                Consentimiento de geolocalización — Versión vigente: {geoDocument.version}
              </Text>
            ) : loadingGeoDoc ? (
              <Text style={styles.versionText}>
                Cargando versión vigente del Consentimiento de geolocalización...
              </Text>
            ) : geoDocError ? (
              <View style={styles.retryRow}>
                <Text style={styles.error}>{geoDocError}</Text>
                <Pressable
                  style={styles.secondaryLink}
                  accessibilityRole="button"
                  accessibilityLabel="Reintentar"
                  onPress={() => void loadGeoDocument()}
                >
                  <Text style={styles.secondaryLinkText}>Reintentar</Text>
                </Pressable>
              </View>
            ) : null}
            <Text style={styles.bodyText}>
              Para recibir y realizar entregas necesitamos conocer tu ubicación en tiempo real solo
              mientras tengas el turno activado o una entrega en curso. Cuando terminas el turno,
              dejamos de recibir tu ubicación.
            </Text>
            <Text style={styles.bodyText}>
              Este permiso es voluntario y puedes retirarlo cuando quieras en Configuración →
              Privacidad → Ubicación o en los ajustes de tu teléfono.
            </Text>
            <View style={styles.switchRow}>
              <Switch
                value={geoConsentBox}
                onValueChange={setGeoConsentBox}
                trackColor={{ false: BRAND_COLORS.silver, true: BRAND_COLORS.turquoise }}
                thumbColor={BRAND_COLORS.indigo}
              />
              <Text style={styles.switchLabel}>
                Autorizo de forma expresa a DOMIGOO a recolectar y tratar mi ubicación en tiempo
                real en los términos anteriores.
              </Text>
            </View>
            <View style={styles.buttonRow}>
              <Button
                title="Permitir"
                color={BRAND_COLORS.indigo}
                disabled={loadingGeoDoc || geoDocument === null}
                onPress={() => void onAllowGeolocation()}
              />
              <Button
                title="Ahora no"
                color={BRAND_COLORS.textMuted}
                onPress={onDeclineGeolocation}
              />
            </View>
          </View>
        ) : null}

        {state.screen === "AVAILABILITY" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              Estado: {state.available ? "Disponible" : "Desconectado"}
            </Text>
            <Button
              title={state.available ? "Pasar a desconectado" : "Pasar a disponible"}
              color={BRAND_COLORS.indigo}
              onPress={() => void onToggleAvailable(!state.available)}
            />
            <View style={styles.privacySection}>
              <Text style={styles.sectionTitle}>Configuración → Privacidad → Ubicación</Text>
              {state.hasGeolocationConsent ? (
                <Button
                  title="Revocar ubicación"
                  color={BRAND_COLORS.errorText}
                  onPress={() => void onRevokeGeolocation()}
                />
              ) : (
                <Button
                  title="Activar consentimiento de ubicación"
                  color={BRAND_COLORS.indigo}
                  onPress={() => {
                    setState((prev) => ({ ...prev, screen: "GEOLOCATION_CONSENT" }));
                  }}
                />
              )}
            </View>
          </View>
        ) : null}

        {state.screen === "OFFER" && displayOffer ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Nueva oferta de domicilio</Text>
            <Text style={styles.bodyText}>Recoger en: {displayOffer.pickupAddress}</Text>
            <Text style={styles.bodyText}>Entregar en: {displayOffer.dropoffAddress}</Text>
            <Text style={styles.bodyText}>Domicilio: ${displayOffer.deliveryFeeCop} COP</Text>
            {displayOffer.customerPhone ? (
              <Text style={styles.bodyText}>Teléfono cliente: {displayOffer.customerPhone}</Text>
            ) : null}
          </View>
        ) : null}

        {state.screen === "JOURNEY" && displayOrder ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Pedido en curso</Text>
            <Text style={styles.bodyText}>Estado: {displayOrder.status}</Text>
          </View>
        ) : null}

        {state.screen === "PIN_PICKUP" || state.screen === "PIN_DELIVERY" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>
              {state.screen === "PIN_PICKUP"
                ? "Ingresa el PIN de recogida"
                : "Ingresa el PIN de entrega"}
            </Text>
            <TextInput
              keyboardType="number-pad"
              maxLength={6}
              value={pinDigits}
              onChangeText={setPinDigits}
              placeholder="0000"
              placeholderTextColor={BRAND_COLORS.textMuted}
              style={styles.input}
            />
            <Button
              title="Validar PIN"
              color={BRAND_COLORS.indigo}
              onPress={() =>
                void onSubmitPin(state.screen === "PIN_PICKUP" ? "pickup" : "delivery")
              }
            />
          </View>
        ) : null}

        {state.screen === "DONE" ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Entrega completada</Text>
            <Text style={styles.bodyText}>Pedido entregado correctamente.</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: BRAND_COLORS.white,
  },
  header: {
    backgroundColor: BRAND_COLORS.indigo,
    paddingHorizontal: 20,
    paddingVertical: 18,
    alignItems: "center",
    borderBottomWidth: 2,
    borderBottomColor: BRAND_COLORS.turquoise,
  },
  wordmark: {
    fontSize: 26,
    fontWeight: "800",
    fontStyle: "italic",
    letterSpacing: -0.5,
  },
  wordmarkDomi: {
    color: BRAND_COLORS.white,
  },
  wordmarkGoo: {
    color: BRAND_COLORS.turquoise,
  },
  slogan: {
    color: BRAND_COLORS.silver,
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 2.4,
    marginTop: 2,
  },
  cityBadge: {
    marginTop: 8,
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: BRAND_RADII.pill,
    borderWidth: 1,
    borderColor: BRAND_COLORS.turquoise,
    color: BRAND_COLORS.turquoise,
    fontSize: 11,
    fontWeight: "700",
  },
  content: {
    padding: 20,
    gap: 14,
  },
  homeWrapper: {
    gap: 16,
    alignItems: "center",
  },
  homeCardsRow: {
    flexDirection: "row",
    gap: 10,
    width: "100%",
  },
  homeCard: {
    flex: 1,
    backgroundColor: BRAND_COLORS.surface,
    borderRadius: BRAND_RADII.md,
    borderWidth: 1,
    borderColor: BRAND_COLORS.border,
    paddingVertical: 16,
    paddingHorizontal: 6,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    minHeight: 108,
  },
  homeCardBadge: {
    fontSize: 22,
  },
  homeCardTitle: {
    color: BRAND_COLORS.indigo,
    fontSize: 12,
    fontWeight: "700",
    textAlign: "center",
  },
  noticeBox: {
    width: "100%",
    backgroundColor: "#E9F8F7",
    borderColor: BRAND_COLORS.turquoise,
    borderWidth: 1,
    borderRadius: BRAND_RADII.sm,
    padding: 12,
    color: BRAND_COLORS.indigo,
    fontSize: 13,
  },
  pillButton: {
    width: "100%",
    minHeight: 52,
    borderRadius: BRAND_RADII.pill,
    backgroundColor: BRAND_COLORS.indigo,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 20,
  },
  pillButtonText: {
    color: BRAND_COLORS.white,
    fontSize: 16,
    fontWeight: "700",
  },
  primaryButton: {
    minHeight: 48,
    borderRadius: BRAND_RADII.sm,
    backgroundColor: BRAND_COLORS.indigo,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 14,
  },
  primaryButtonDisabled: {
    opacity: 0.45,
  },
  primaryButtonText: {
    color: BRAND_COLORS.white,
    fontSize: 15,
    fontWeight: "700",
  },
  authModeRow: {
    flexDirection: "row",
    gap: 8,
    width: "100%",
  },
  authModeButton: {
    flex: 1,
    minHeight: 44,
    borderRadius: BRAND_RADII.sm,
    borderWidth: 1,
    borderColor: BRAND_COLORS.borderStrong,
    backgroundColor: BRAND_COLORS.white,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 8,
    paddingVertical: 8,
  },
  authModeButtonActive: {
    backgroundColor: BRAND_COLORS.indigo,
    borderColor: BRAND_COLORS.indigo,
  },
  authModeButtonText: {
    color: BRAND_COLORS.indigo,
    fontSize: 13,
    fontWeight: "700",
    textAlign: "center",
  },
  authModeButtonTextActive: {
    color: BRAND_COLORS.white,
  },
  consentsGroup: {
    gap: 10,
    width: "100%",
  },
  consentBlock: {
    width: "100%",
    gap: 2,
  },
  consentRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    minHeight: 44,
    paddingVertical: 6,
    width: "100%",
  },
  legalLinksRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    paddingLeft: 34,
    width: "100%",
  },
  legalLinkButton: {
    minHeight: 44,
    justifyContent: "center",
    paddingVertical: 8,
    paddingHorizontal: 4,
    maxWidth: "100%",
  },
  legalLinkText: {
    color: BRAND_COLORS.indigo,
    fontSize: 13,
    fontWeight: "700",
    textDecorationLine: "underline",
    flexShrink: 1,
  },
  checkboxBox: {
    width: 24,
    height: 24,
    marginTop: 2,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: BRAND_COLORS.indigo,
    backgroundColor: BRAND_COLORS.white,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  checkboxBoxChecked: {
    backgroundColor: BRAND_COLORS.indigo,
    borderColor: BRAND_COLORS.indigo,
  },
  checkboxMark: {
    color: BRAND_COLORS.white,
    fontSize: 14,
    fontWeight: "700",
  },
  consentLabel: {
    flex: 1,
    flexShrink: 1,
    color: BRAND_COLORS.textPrimary,
    fontSize: 13,
    lineHeight: 19,
  },
  helperText: {
    color: BRAND_COLORS.textMuted,
    fontSize: 12,
    lineHeight: 17,
  },
  secondaryLink: {
    minHeight: 44,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 12,
  },
  secondaryLinkText: {
    color: BRAND_COLORS.indigo,
    fontSize: 15,
    fontWeight: "700",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: BRAND_COLORS.indigo,
  },
  bodyText: {
    color: BRAND_COLORS.textPrimary,
    fontSize: 14,
  },
  versionText: {
    color: BRAND_COLORS.textMuted,
    fontSize: 13,
    fontWeight: "600",
  },
  retryRow: {
    gap: 8,
  },
  locationBadge: {
    backgroundColor: BRAND_COLORS.successBg,
    color: BRAND_COLORS.successText,
    padding: 10,
    borderRadius: BRAND_RADII.sm,
    fontWeight: "600",
  },
  card: {
    backgroundColor: BRAND_COLORS.surface,
    borderWidth: 1,
    borderColor: BRAND_COLORS.border,
    padding: 16,
    borderRadius: BRAND_RADII.md,
    gap: 12,
    width: "100%",
  },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: BRAND_COLORS.borderStrong,
    borderRadius: BRAND_RADII.sm,
    paddingHorizontal: 12,
    color: BRAND_COLORS.indigo,
    backgroundColor: BRAND_COLORS.surface,
    width: "100%",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minHeight: 44,
    width: "100%",
  },
  switchLabel: {
    flex: 1,
    flexShrink: 1,
    color: BRAND_COLORS.textPrimary,
  },
  buttonRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: 12,
  },
  privacySection: {
    marginTop: 12,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: BRAND_COLORS.border,
    gap: 8,
  },
  error: {
    backgroundColor: BRAND_COLORS.errorBg,
    color: BRAND_COLORS.errorText,
    padding: 10,
    borderRadius: BRAND_RADII.sm,
    fontWeight: "600",
  },
});
