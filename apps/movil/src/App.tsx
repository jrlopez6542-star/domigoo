import { PublicCustomerScreen } from "./screens/public-customer";
import { RestaurantArea } from "./screens/restaurant-area";
import { NoticeCenter } from "./screens/notices";
import tone from "../assets/offer.wav";
import { BRAND_COLORS, BRAND_RADII } from "@domigoo/brand";
import { useAudioPlayer } from "expo-audio";
import { useKeepAwake } from "expo-keep-awake";
import * as Location from "expo-location";
import * as SecureStore from "expo-secure-store";
import { StatusBar } from "expo-status-bar";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  AppState,
  Keyboard,
  Linking,
  Modal,
  Pressable,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Switch,
  useWindowDimensions,
  Vibration,
  View,
} from "react-native";
import {
  buildCourierRegistrationDocuments,
  canSubmitCourierRegistration,
  CourierApiClient,
  CourierApiError,
  INTERNATIONAL_TRANSMISSION_CONSENT_DETAIL,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  MOBILE_SESSION_EXPIRED_MESSAGE,
  MOBILE_WEB_BASE_URL,
  MOBILE_REGISTRATION_DOCS_LOAD_ERROR,
  MOBILE_REGISTRATION_VALIDATION_FALLBACK_MESSAGE,
  OutdatedLegalDocumentsError,
  sanitizeMobileMessage,
  validateCourierRegistrationForm,
  type AvailableCourierOffer,
  type CourierOrderState,
  type PublishedLegalDocument,
  type LegalAcceptanceRequirement,
  type MobilePublicLegalKind,
} from "./api/client";
import {
  initialCourierState,
  nextScreenAfterLogin,
  sanitizeOfferForDisplay,
  screenForOrderStatus,
  type CourierMachineState,
} from "./state/courier-machine";

import { resolveApiBaseUrl } from "./config/endpoints";
import { TrackingAppLinkListener } from "./screens/tracking-app-link";
import { DesignProvider, Text, TextInput, useDesign } from "./ui/design";
import { homeLayout, type DesignPalette } from "./ui/layout";
import { HomeGlyph, NativeHeader } from "./ui/native-header";
import { Action as Button } from "./screens/action";
import { Delivery } from "./screens/delivery";
import { Verification } from "./screens/verification";
import { LOCATION_INTERVAL_MS, shouldShareLocation } from "./state/journey";
import {
  OfferAlerts,
  offerCountdown,
  secondsLeft,
  sortLiveOffers,
  startSerialPoll,
} from "./state/offers";
import {
  closeSession,
  hasErrorCode,
  restoreSession,
  sessionKeyForOrigin,
  SOUND_KEY,
} from "./state/session";

const API_URL = resolveApiBaseUrl({ env: process.env.EXPO_PUBLIC_API_URL, isDev: __DEV__ });
const SECURE_KEY = sessionKeyForOrigin(API_URL ?? "unconfigured");

const PROFILE_LABELS: Readonly<Record<string, string>> = {
  REGISTERING: "En registro",
  PENDING_VERIFICATION: "En revisión",
  NEEDS_CHANGES: "Requiere cambios",
  APPROVED: "Aprobado",
  REJECTED: "No aprobado",
  SUSPENDED: "Suspendido",
};

function isAppForeground(): boolean {
  return AppState.currentState === "active";
}

function KeepScreenAwake() {
  useKeepAwake("domigoo.available");
  return null;
}

export default function App() {
  return (
    <DesignProvider>
      <AppContent />
      {API_URL ? (
        <TrackingAppLinkListener apiOrigin={API_URL} webOrigin={MOBILE_WEB_BASE_URL} />
      ) : null}
    </DesignProvider>
  );
}

function AppContent() {
  const { palette } = useDesign();
  const { width, fontScale } = useWindowDimensions();
  const styles = useMemo(
    () => createStyles(palette, homeLayout(width, fontScale)),
    [palette, width, fontScale],
  );
  const [client] = useState(() => new CourierApiClient(API_URL ?? ""));
  const loadNotices = useCallback(() => client.recentNotices(), [client]);
  const [state, setState] = useState<CourierMachineState>(initialCourierState);
  const [showHome, setShowHome] = useState(true);
  const [restaurantArea, setRestaurantArea] = useState(false);
  const [customerMode, setCustomerMode] = useState<"directory" | "tracking" | null>(null);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [internationalTransmissionAccepted, setInternationalTransmissionAccepted] = useState(false);
  const [sensitiveDataAccepted, setSensitiveDataAccepted] = useState(false);
  const [legalDocs, setLegalDocs] = useState<PublishedLegalDocument[]>([]);
  const [legalViewer, setLegalViewer] = useState<{
    document: PublishedLegalDocument;
    requirement?: LegalAcceptanceRequirement;
    profile?: boolean;
  } | null>(null);
  const [legalRequirements, setLegalRequirements] = useState<LegalAcceptanceRequirement[] | null>(
    null,
  );
  const [legalReviewOpen, setLegalReviewOpen] = useState(false);
  const [legalViewerBusy, setLegalViewerBusy] = useState(false);
  const [legalViewerError, setLegalViewerError] = useState("");
  const [loadingLegalDocs, setLoadingLegalDocs] = useState(false);
  const [legalDocsError, setLegalDocsError] = useState("");
  const [submittingAuth, setSubmittingAuth] = useState(false);
  const authLocked = useRef(false);
  const [pinDigits, setPinDigits] = useState("");
  const [geoConsentBox, setGeoConsentBox] = useState(false);
  const [geoDocument, setGeoDocument] = useState<PublishedLegalDocument | null>(null);
  const [loadingGeoDoc, setLoadingGeoDoc] = useState(false);
  const [geoDocError, setGeoDocError] = useState("");
  const [feedback, setFeedback] = useState("");
  const [restoring, setRestoring] = useState(API_URL !== null);
  const [offline, setOffline] = useState(false);
  const [profileStatus, setProfileStatus] = useState("");
  const [account, setAccount] = useState(false);
  const [verification, setVerification] = useState(false);
  const [requiredPassword, setRequiredPassword] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [offerSound, setOfferSound] = useState(true);
  const offerSoundRef = useRef(true);
  const [foreground, setForeground] = useState(isAppForeground);
  const [locationPermission, setLocationPermission] = useState(false);
  const [deviceSharingEnabled, setDeviceSharingEnabled] = useState(false);
  const deviceSharing = useRef(false);

  const [lastLocation, setLastLocation] = useState<number | null>(null);
  const [clock, setClock] = useState(Date.now);
  const [offerError, setOfferError] = useState("");
  const [offerRefresh, triggerOfferRefresh] = useState(0);
  const [locationMessage, setLocationMessage] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [profileFirst, setProfileFirst] = useState("");
  const [profileLast, setProfileLast] = useState("");
  const [profileDoc, setProfileDoc] = useState("");
  const [profileDocKind, setProfileDocKind] = useState<"CC" | "CE">("CC");
  const [profileConsentRequired, setProfileConsentRequired] = useState(false);
  const actionLocked = useRef(false);
  // El teclado de números tapa "Validar PIN": al enfocar el PIN se baja hasta el botón (solo lo
  // necesario, para no saltar al inicio) y la tecla ✓ del teclado valida por el mismo camino.
  const mainScroll = useRef<ScrollView | null>(null);
  // Con edge-to-edge, adjustResize no encoge la ventana: se reserva abajo el alto del teclado
  // para poder desplazar "Validar PIN" por encima de él.
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const pinFocused = useRef(false);
  useEffect(() => {
    const shown = Keyboard.addListener("keyboardDidShow", (event) => {
      setKeyboardHeight(event.endCoordinates.height);
    });
    const hidden = Keyboard.addListener("keyboardDidHide", () => {
      setKeyboardHeight(0);
    });
    return () => {
      shown.remove();
      hidden.remove();
    };
  }, []);
  useEffect(() => {
    if (keyboardHeight > 0 && pinFocused.current) {
      const timer = setTimeout(() => {
        mainScroll.current?.scrollToEnd({ animated: true });
      }, 80);
      return () => {
        clearTimeout(timer);
      };
    }
    return undefined;
  }, [keyboardHeight]);
  const offerPollBusy = useRef(false);
  const locationPollBusy = useRef(false);
  const alertState = useRef(new OfferAlerts());
  const offerKeys = useRef(new Map<string, string>());
  const optionalGeoDismissed = useRef(false);
  const canUseThisDeviceLocation = useCallback(
    () => deviceSharing.current && !optionalGeoDismissed.current,
    [],
  );
  const signedInEpoch = useRef(0);
  const player = useAudioPlayer(tone);
  const stateRef = useRef(state);
  stateRef.current = state;
  const approved = profileStatus === "APPROVED";
  const activeOrder = state.order !== null && state.order.status !== "DELIVERED";
  const sharing = shouldShareLocation({
    foreground,
    consent: state.hasGeolocationConsent,
    permission: locationPermission && deviceSharingEnabled,
    available: state.available,
    activeOrder,
  });

  const sync = useCallback(async () => {
    if (!API_URL) return;
    const epoch = ++signedInEpoch.current;
    setRestoring(true);
    setOffline(false);
    const result = await restoreSession(client, SecureStore, SECURE_KEY);
    if (epoch !== signedInEpoch.current) return;
    if (result.kind === "signed_in") {
      setShowHome(false);
      setProfileStatus(result.profile?.status ?? "");
      const order = result.order;
      setState((prev) => ({
        ...prev,
        hasProfile: result.profile !== null,
        hasGeolocationConsent: result.geo && !optionalGeoDismissed.current,
        geolocationConsentId: result.geo ? prev.geolocationConsentId : null,
        order,
        screen:
          result.profile === null
            ? "PROFILE"
            : !result.geo && !optionalGeoDismissed.current
              ? "GEOLOCATION_CONSENT"
              : order
                ? screenForOrderStatus(order.status)
                : nextScreenAfterLogin(true),
      }));
    } else if (result.kind === "anonymous") {
      setProfileStatus("");
      setState(initialCourierState());
    } else if (result.kind === "change_password") {
      setShowHome(false);
      setRequiredPassword(true);
      setState((prev) => ({ ...prev, screen: "CHANGE_PASSWORD" }));
    } else {
      setOffline(true);
    }
    setRestoring(false);
  }, [client]);

  useEffect(() => {
    void sync();
  }, [sync]);

  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      setForeground(next === "active");
      if (next !== "active") {
        player.pause();
        setLastLocation(null);
      }
    });
    return () => {
      subscription.remove();
    };
  }, [player]);

  useEffect(() => {
    if (!foreground || !state.hasGeolocationConsent) return;
    let active = true;
    void Location.getForegroundPermissionsAsync()
      .then((value) => {
        if (active) setLocationPermission(value.granted);
      })
      .catch(() => {
        if (active) setLocationPermission(false);
      });
    return () => {
      active = false;
    };
  }, [foreground, state.hasGeolocationConsent]);

  useEffect(() => {
    void SecureStore.getItemAsync(SOUND_KEY)
      .then((stored) => {
        if (stored !== null) {
          offerSoundRef.current = stored !== "false";
          setOfferSound(offerSoundRef.current);
        }
      })
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    if (!foreground || (!state.available && !activeOrder)) return;
    setClock(Date.now());
    const id = setInterval(() => {
      setClock(Date.now());
    }, 1_000);
    return () => {
      clearInterval(id);
    };
  }, [foreground, state.available, activeOrder]);

  const handleSessionError = useCallback(
    (error: unknown): boolean => {
      if (error instanceof CourierApiError && error.status === 401) {
        void SecureStore.deleteItemAsync(SECURE_KEY).catch(() => undefined);
        client.setToken(null);
        signedInEpoch.current++;
        deviceSharing.current = false;
        setDeviceSharingEnabled(false);
        setState(initialCourierState());
        setLastLocation(null);
        setVerification(false);
        setAccount(false);
        setOffline(false);
        setRestoring(false);
        setProfileStatus("");
        setShowHome(false);
        setAuthMode("login");
        setFeedback(MOBILE_SESSION_EXPIRED_MESSAGE);
        return true;
      }
      if (hasErrorCode(error, "PASSWORD_CHANGE_REQUIRED")) {
        setRequiredPassword(true);
        setState((prev) => ({ ...prev, available: false, screen: "CHANGE_PASSWORD" }));
        return true;
      }
      return false;
    },
    [client],
  );

  useEffect(() => {
    if (!foreground || !state.available || !approved || activeOrder || !state.hasGeolocationConsent)
      return;
    return startSerialPoll(
      async (running) => {
        if (offerPollBusy.current || !isAppForeground()) return;
        offerPollBusy.current = true;
        try {
          const current = await client.getAvailableOffers();
          if (!running() || !isAppForeground()) return;
          setState((prev) => ({
            ...prev,
            offers: sortLiveOffers(current, Date.now()),
          }));
          setOfferError("");
        } finally {
          offerPollBusy.current = false;
        }
      },
      10_000,
      (error) => {
        if (!handleSessionError(error))
          setOfferError("No pudimos consultar las ofertas. Volveremos a intentarlo.");
      },
    );
  }, [
    client,
    foreground,
    state.available,
    approved,
    activeOrder,
    state.hasGeolocationConsent,
    offerRefresh,
    handleSessionError,
  ]);

  useEffect(() => {
    if (!foreground || !state.available || activeOrder || !state.hasGeolocationConsent) return;
    const ids = state.offers
      .filter((offer) => offer.expiresAt && secondsLeft(offer.expiresAt, clock) > 0)
      .map((offer) => offer.id);
    const alerts = alertState.current.step(ids, clock);
    if (!alerts.length) return;
    if (alerts.includes("new")) Vibration.vibrate([0, 200, 100, 200]);
    if (offerSound) {
      void player
        .seekTo(0)
        .then(() => {
          if (isAppForeground() && stateRef.current.available && offerSoundRef.current)
            player.play();
        })
        .catch(() => undefined);
    }
  }, [
    foreground,
    state.available,
    state.hasGeolocationConsent,
    activeOrder,
    state.offers,
    clock,
    offerSound,
    player,
  ]);

  useEffect(() => {
    if (!sharing || state.screen === "CHANGE_PASSWORD" || restoring || offline) return;
    return startSerialPoll(
      async (running) => {
        if (locationPollBusy.current || !isAppForeground()) return;
        locationPollBusy.current = true;
        try {
          if (!(await Location.getForegroundPermissionsAsync()).granted) {
            if (running()) setLocationPermission(false);
            return;
          }
          if (!running() || !isAppForeground() || !canUseThisDeviceLocation()) return;
          const position = await Location.getCurrentPositionAsync({
            accuracy: Location.Accuracy.High,
          });
          const latest = stateRef.current;
          if (
            !running() ||
            !isAppForeground() ||
            !canUseThisDeviceLocation() ||
            !latest.hasGeolocationConsent ||
            (!latest.available && (!latest.order || latest.order.status === "DELIVERED"))
          )
            return;
          const { latitude, longitude, accuracy } = position.coords;
          await client.sendLocation({
            hasGeolocationConsent: true,
            latitude,
            longitude,
            ...(accuracy !== null && accuracy >= 0 && accuracy <= 10_000
              ? { accuracyM: accuracy }
              : {}),
          });
          if (running() && isAppForeground()) {
            setLastLocation(Date.now());
            setLocationMessage("");
          }
        } finally {
          locationPollBusy.current = false;
        }
      },
      LOCATION_INTERVAL_MS,
      (error) => {
        setLastLocation(null);
        if (handleSessionError(error)) return;
        if (
          hasErrorCode(error, "GEOLOCATION_CONSENT_REQUIRED") ||
          (error instanceof CourierApiError &&
            error.status === 422 &&
            /consentimiento de geolocalización/i.test(error.message))
        ) {
          setGeoConsentBox(false);
          setState((prev) => ({
            ...prev,
            available: false,
            hasGeolocationConsent: false,
            geolocationConsentId: null,
            screen: "GEOLOCATION_CONSENT",
          }));
        } else if (hasErrorCode(error, "AVAILABILITY_NOT_ACTIVE")) {
          setLocationMessage("La ubicación se reanudará al activar la disponibilidad.");
          setState((prev) => ({ ...prev, available: false, offers: [] }));
        } else {
          setLocationMessage("No pudimos actualizar tu ubicación. Volveremos a intentarlo.");
        }
      },
    );
  }, [
    client,
    sharing,
    state.screen,
    restoring,
    offline,
    handleSessionError,
    canUseThisDeviceLocation,
  ]);

  const runAction = async (
    action: () => Promise<void>,
    fallback = "No se pudo completar. Inténtalo de nuevo.",
  ) => {
    if (actionLocked.current) return;
    actionLocked.current = true;
    setActionBusy(true);
    setFeedback("");
    try {
      await action();
    } catch (error) {
      if (!handleSessionError(error)) {
        setFeedback(sanitizeMobileMessage(error instanceof Error ? error.message : "", fallback));
      }
    } finally {
      actionLocked.current = false;
      setActionBusy(false);
    }
  };

  async function openExternal(url: string) {
    try {
      await Linking.openURL(url);
    } catch {
      setFeedback("No pudimos abrir ese enlace en tu teléfono.");
    }
  }

  function openWebPath(path: string) {
    if (!MOBILE_WEB_BASE_URL) {
      setFeedback("La web de DOMIGOO estará disponible próximamente.");
      return;
    }
    Alert.alert("Abrir la web de DOMIGOO", "Vas a salir de la app y abrir tu navegador.", [
      { text: "Volver", style: "cancel" },
      {
        text: "Abrir navegador",
        onPress: () => void openExternal(`${MOBILE_WEB_BASE_URL}${path}`),
      },
    ]);
  }

  async function saveSession(token: string, mustChangePassword?: boolean) {
    try {
      await SecureStore.setItemAsync(SECURE_KEY, token);
    } catch {
      client.setToken(null);
      throw new Error("No se pudo guardar la sesión de forma segura en este teléfono.");
    }
    setPhone("");
    setPassword("");
    if (mustChangePassword) {
      setRequiredPassword(true);
      setState((prev) => ({ ...prev, screen: "CHANGE_PASSWORD" }));
      return;
    }
    await sync();
  }

  function changePassword() {
    void runAction(async () => {
      if (!currentPassword || newPassword.length < 12 || newPassword !== confirmPassword) {
        throw new Error(
          "Ingresa tu contraseña actual y confirma una nueva de al menos 12 caracteres.",
        );
      }
      await client.changePassword(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setRequiredPassword(false);
      await sync();
      setFeedback("Contraseña actualizada.");
    });
  }

  function signOut() {
    void runAction(async () => {
      signedInEpoch.current++;
      if (stateRef.current.available && !activeOrder)
        void client.setAvailability("OFFLINE").catch(() => undefined);
      deviceSharing.current = false;
      setDeviceSharingEnabled(false);
      try {
        await closeSession(client, SecureStore, SECURE_KEY);
      } finally {
        setState(initialCourierState());
        setOffline(false);
        setRestoring(false);
      }
      setShowHome(true);
      setAuthMode("login");
      setPassword("");
      setPhone("");
      setRequiredPassword(false);
      setProfileStatus("");
      setAccount(false);
      setVerification(false);
      setLastLocation(null);
      setGeoConsentBox(false);
      setPinDigits("");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setProfileFirst("");
      setProfileLast("");
      setProfileDoc("");
      setProfileDocKind("CC");
      setProfileConsentRequired(false);
      setLocationMessage("");
      setOfferError("");
      optionalGeoDismissed.current = false;
      alertState.current = new OfferAlerts();
      offerKeys.current.clear();
    });
  }

  async function refreshProfile() {
    try {
      const result = await client.getProfile();
      setProfileStatus(result?.status ?? "");
    } catch (error) {
      if (!handleSessionError(error)) throw error;
    }
  }

  function createProfile() {
    void runAction(async () => {
      if (!(await client.checkConsent("DOCUMENT_STORAGE"))) {
        setProfileConsentRequired(true);
        throw new Error("Autoriza el tratamiento de documentos para crear tu perfil.");
      }
      if (!profileFirst.trim() || !profileLast.trim() || !/^\d{5,15}$/.test(profileDoc.trim())) {
        throw new Error("Revisa tus nombres, apellidos y número de documento.");
      }
      await client.createProfile({
        firstName: profileFirst.trim(),
        lastName: profileLast.trim(),
        documentType: profileDocKind,
        documentNumber: profileDoc.trim(),
      });
      setProfileFirst("");
      setProfileLast("");
      setProfileDoc("");
      setProfileConsentRequired(false);
      await sync();
    });
  }

  function consentForProfile() {
    void runAction(async () => {
      const current = await client.getPublishedLegalDocument("DOCUMENT_PROCESSING");
      if (!current) throw new Error("La autorización vigente no está disponible.");
      setLegalViewerError("");
      setLegalViewer({ document: current, profile: true });
    });
  }

  function onOffer(offer: AvailableCourierOffer, accept: boolean) {
    void runAction(async () => {
      if (secondsLeft(offer.expiresAt, Date.now()) === 0) throw new Error("Esta oferta ya venció.");
      alertState.current.answer(offer.id);
      try {
        if (accept) {
          const key = offerKeys.current.get(offer.id) ?? `movil-${offer.id}-${String(Date.now())}`;
          offerKeys.current.set(offer.id, key);
          await client.acceptOffer(offer.id, key);
          try {
            const order = await client.getActiveOrder();
            if (!order) throw new Error("El pedido aún no está disponible.");
            setState((prev) => ({
              ...prev,
              order,
              offers: [],
              screen: screenForOrderStatus(order.status),
            }));
          } catch (error) {
            if (handleSessionError(error)) return;
            setState((prev) => ({
              ...prev,
              order: { id: offer.orderId, status: "ACCEPTED" },
              offers: [],
              screen: "JOURNEY",
            }));
            setFeedback(
              "Oferta aceptada. No pudimos cargar el detalle; puedes volver a consultarlo.",
            );
          }
        } else {
          await client.declineOffer(offer.id);
          setState((prev) => ({
            ...prev,
            offers: prev.offers.filter((item) => item.id !== offer.id),
          }));
        }
      } catch (error) {
        if (error instanceof CourierApiError && [404, 409, 422].includes(error.status)) {
          setState((prev) => ({
            ...prev,
            offers: prev.offers.filter((item) => item.id !== offer.id),
          }));
          setOfferError(
            "La oferta venció, ya fue tomada o no está disponible. Buscando otras ofertas.",
          );
          triggerOfferRefresh((n) => n + 1);
          return;
        }
        throw error;
      }
    });
  }

  function updateOrder(status: CourierOrderState["status"]) {
    setState((prev) => ({
      ...prev,
      order: prev.order ? { ...prev.order, status } : null,
      screen: screenForOrderStatus(status),
    }));
  }

  function loadActiveOrder() {
    void runAction(async () => {
      const order = await client.getActiveOrder();
      setState((prev) => ({
        ...prev,
        order,
        screen: order ? screenForOrderStatus(order.status) : "AVAILABILITY",
      }));
    });
  }

  function advanceOrder(step: "arrive-pickup" | "at-pickup" | "at-dropoff") {
    void runAction(async () => {
      if (!stateRef.current.order) return;
      const result = await client.advanceStep(stateRef.current.order.id, step);
      updateOrder(result.status as CourierOrderState["status"]);
    });
  }

  function cancelOrder(reason: string) {
    void runAction(async () => {
      if (!stateRef.current.order) return;
      try {
        await client.cancelOrder(stateRef.current.order.id, reason);
        setState((prev) => ({ ...prev, order: null, screen: "AVAILABILITY" }));
        setFeedback("Soltaste el pedido. El restaurante será avisado.");
      } catch (error) {
        if (error instanceof CourierApiError && error.status === 422) {
          throw new Error("No puedes soltar este pedido si ya lo recogiste o cambió de estado.", {
            cause: error,
          });
        }
        throw error;
      }
    });
  }

  function requestDeviceLocation() {
    void runAction(async () => {
      if (!stateRef.current.hasGeolocationConsent) return;
      const permission = await Location.requestForegroundPermissionsAsync();
      setLocationPermission(permission.granted);
      deviceSharing.current = permission.granted;
      setDeviceSharingEnabled(permission.granted);
      if (!permission.granted) {
        setFeedback(
          "Sin ubicación: no recibirás ofertas. Puedes habilitarla en los ajustes del teléfono.",
        );
      }
    });
  }

  const resetRegistrationConsents = useCallback(() => {
    setTermsAccepted(false);
    setPrivacyAccepted(false);
    setInternationalTransmissionAccepted(false);
    setSensitiveDataAccepted(false);
  }, []);

  const loadLegalDocuments = useCallback(async () => {
    setLoadingLegalDocs(true);
    setLegalDocsError("");
    setLegalDocs([]);
    resetRegistrationConsents();
    try {
      const [courierTerms, privacy, authorization, sensitive] = await Promise.all([
        client.getPublishedLegalDocument("TERMS_COURIER"),
        client.getPublishedLegalDocument("PRIVACY_NOTICE"),
        client.getPublishedLegalDocument("DATA_PROCESSING_AUTH"),
        client.getPublishedLegalDocument("DOCUMENT_PROCESSING"),
      ]);
      const terms =
        courierTerms ?? (authorization ? null : await client.getPublishedLegalDocument("TERMS"));
      const docs = [terms, privacy, authorization, sensitive].filter(
        (document) => document !== null,
      );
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
  }, [client, resetRegistrationConsents]);

  const loadGeoDocument = useCallback(async () => {
    setLoadingGeoDoc(true);
    setGeoDocError("");
    setGeoDocument(null);
    setGeoConsentBox(false);
    try {
      const found = await client.getPublishedLegalDocument("GEOLOCATION_CONSENT");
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
  const termsDoc =
    legalDocs.find((doc) => doc.kind === "TERMS_COURIER" || doc.kind === "TERMS") ?? null;
  const privacyDoc =
    legalDocs.find((doc) => doc.kind === "DATA_PROCESSING_AUTH") ??
    legalDocs.find((doc) => doc.kind === "PRIVACY_NOTICE") ??
    null;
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
    if (authLocked.current) return;
    authLocked.current = true;
    setFeedback("");
    setSubmittingAuth(true);
    try {
      const result = await client.login(phone, password);
      await saveSession(result.token, result.mustChangePassword);
    } catch (err) {
      setFeedback(
        sanitizeMobileMessage(
          err instanceof Error ? err.message : "",
          "No se pudo iniciar sesión. Verifica tus datos e inténtalo de nuevo.",
        ),
      );
    } finally {
      authLocked.current = false;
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
    if (authLocked.current) return;
    authLocked.current = true;
    setSubmittingAuth(true);
    try {
      const result = await client.registerCourier({
        identifier: phone,
        password,
        consents: {
          termsAccepted,
          privacyAccepted,
          internationalTransmissionAccepted,
          sensitiveDataAccepted,
          documents: registrationDocuments,
        },
      });
      resetRegistrationConsents();
      await saveSession(result.token, result.mustChangePassword);
    } catch (err) {
      if (err instanceof OutdatedLegalDocumentsError) {
        void loadLegalDocuments();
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
      authLocked.current = false;
      setSubmittingAuth(false);
    }
  }

  function showLegalDocument(document: PublishedLegalDocument | null) {
    if (document === null) {
      setFeedback("El documento vigente no está disponible.");
      return;
    }
    setLegalViewerError("");
    setLegalViewer({ document });
  }

  async function openPublicDocument(kind: MobilePublicLegalKind) {
    try {
      showLegalDocument(await client.getPublishedLegalDocument(kind));
    } catch {
      setFeedback("No pudimos abrir el documento vigente. Intenta de nuevo.");
    }
  }

  const loadLegalRequirements = useCallback(async () => {
    const epoch = signedInEpoch.current;
    try {
      const requirements = await client.getLegalAcceptance();
      if (epoch === signedInEpoch.current) setLegalRequirements(requirements);
    } catch (error) {
      if (epoch === signedInEpoch.current) {
        handleSessionError(error);
        setLegalRequirements(null);
      }
    }
  }, [client, handleSessionError]);

  useEffect(() => {
    if (restoring || state.screen === "LOGIN" || state.screen === "CHANGE_PASSWORD") {
      setLegalRequirements(null);
      setLegalReviewOpen(false);
      setLegalViewer(null);
      return;
    }
    void loadLegalRequirements();
  }, [state.screen, restoring, loadLegalRequirements]);

  async function reviewRequirement(requirement: LegalAcceptanceRequirement) {
    try {
      const document = await client.getPublishedLegalDocument(
        requirement.kind as MobilePublicLegalKind,
      );
      if (
        !requirement.current ||
        !document ||
        document.id !== requirement.current.id ||
        document.version !== requirement.current.version ||
        document.contentHash !== requirement.current.contentHash
      ) {
        await loadLegalRequirements();
        setFeedback("El documento cambió. Abre de nuevo la versión vigente.");
        return;
      }
      setLegalViewerError("");
      setLegalViewer({ document, requirement });
    } catch (error) {
      if (!handleSessionError(error)) setFeedback("No pudimos abrir la versión vigente.");
    }
  }

  async function acceptViewedDocument() {
    if (!legalViewer || legalViewerBusy) return;
    const viewed = legalViewer;
    setLegalViewerBusy(true);
    setLegalViewerError("");
    try {
      if (viewed.requirement) {
        await client.acceptLegalRequirement(viewed.requirement, viewed.document);
        await loadLegalRequirements();
      } else if (viewed.profile) {
        await client.grantDocumentConsent(viewed.document.id);
        setProfileConsentRequired(false);
      } else return;
      setLegalViewer(null);
      setFeedback("Aceptación registrada.");
    } catch (error) {
      if (error instanceof CourierApiError && error.status === 422) {
        setLegalViewer(null);
        await loadLegalRequirements();
        setFeedback(
          "No se registró la aceptación. Consulta la versión vigente e inténtalo de nuevo.",
        );
      } else if (!handleSessionError(error)) {
        setLegalViewerError("No pudimos confirmar la aceptación. Intenta de nuevo.");
      }
    } finally {
      setLegalViewerBusy(false);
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
      let consentId = state.geolocationConsentId;
      if (!(await client.checkConsent("GEOLOCATION"))) {
        const { consentId: granted } = await client.grantGeolocationConsent(geoDocument.id);
        consentId = granted;
      }
      optionalGeoDismissed.current = false;
      setState((prev) => ({
        ...prev,
        hasGeolocationConsent: true,
        geolocationConsentId: consentId,
        screen: prev.order
          ? screenForOrderStatus(prev.order.status)
          : nextScreenAfterLogin(prev.hasProfile),
      }));
    } catch (err) {
      if (err instanceof OutdatedLegalDocumentsError) {
        void loadGeoDocument();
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
    optionalGeoDismissed.current = true;
    deviceSharing.current = false;
    setDeviceSharingEnabled(false);
    setGeoConsentBox(false);
    setState((prev) => ({
      ...prev,
      hasGeolocationConsent: false,
      available: false,
      screen: prev.order ? screenForOrderStatus(prev.order.status) : "AVAILABILITY",
    }));
    setLastLocation(null);
    setFeedback(
      "Permiso de ubicación omitido. Puedes usar tu cuenta, pero sin activar turnos ni recibir entregas.",
    );
  }

  async function onRevokeGeolocation() {
    setFeedback("");
    // Detiene este dispositivo incluso sin red; la revocación de cuenta se confirma en servidor.
    setState((prev) => ({ ...prev, available: false, offers: [] }));
    setLastLocation(null);
    optionalGeoDismissed.current = true;
    deviceSharing.current = false;
    setDeviceSharingEnabled(false);
    try {
      await client.revokeCurrentGeolocationConsent();
      setGeoConsentBox(false);
      setState((prev) => ({
        ...prev,
        available: false,
        hasGeolocationConsent: false,
        geolocationConsentId: null,
        offers: [],
      }));
      setFeedback(
        "Autorización de ubicación revocada. Si tienes un pedido activo, puedes continuarlo.",
      );
    } catch (err) {
      if (!handleSessionError(err)) {
        setFeedback(
          "Este teléfono dejó de compartir ubicación. No se pudo confirmar la revocación de tu cuenta. Puedes volver a intentarlo.",
        );
      }
    }
  }

  function onToggleAvailable(next: boolean) {
    void runAction(async () => {
      if (next && !state.hasGeolocationConsent) {
        setState((prev) => ({ ...prev, screen: "GEOLOCATION_CONSENT" }));
        return;
      }
      if (next && (!locationPermission || !deviceSharingEnabled)) {
        throw new Error(
          "Sin ubicación: no recibirás ofertas. Primero habilita la ubicación de tu teléfono.",
        );
      }
      try {
        await client.setAvailability(next ? "AVAILABLE" : "OFFLINE");
      } catch (error) {
        if (hasErrorCode(error, "GEOLOCATION_CONSENT_REQUIRED")) {
          setState((prev) => ({
            ...prev,
            available: false,
            offers: [],
            hasGeolocationConsent: false,
            screen: "GEOLOCATION_CONSENT",
          }));
          return;
        }
        throw error;
      }
      setState((prev) => ({ ...prev, available: next, offers: next ? prev.offers : [] }));
      if (!next) setLastLocation(null);
    }, "No se pudo cambiar la disponibilidad.");
  }

  function onSubmitPin(kind: "pickup" | "delivery") {
    const order = state.order;
    if (!order || !/^\d{4,12}$/.test(pinDigits)) return;
    void runAction(async () => {
      const submitted = pinDigits;
      setPinDigits("");
      const res =
        kind === "pickup"
          ? await client.submitPickupPin(order.id, submitted)
          : await client.submitDeliveryPin(order.id, submitted);
      updateOrder(res.status as CourierOrderState["status"]);
    }, "El PIN no es válido. Verifica el código.");
  }

  if (!API_URL) {
    return (
      <SafeAreaView style={styles.container}>
        <StatusBar style="light" backgroundColor={BRAND_COLORS.indigo} />
        <NativeHeader />
        <View style={styles.content}>
          <Text style={styles.sectionTitle}>
            La app no está configurada (falta la dirección del servidor)
          </Text>
          <Text style={styles.bodyText}>Comunícate con el equipo de DOMIGOO.</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (customerMode && showHome && state.screen === "LOGIN") {
    return (
      <SafeAreaView style={styles.container}>
        <NativeHeader />
        <ScrollView contentContainerStyle={styles.content}>
          <PublicCustomerScreen
            key={customerMode}
            apiOrigin={API_URL}
            webOrigin={MOBILE_WEB_BASE_URL}
            initialScreen={customerMode}
            onBack={() => {
              setCustomerMode(null);
            }}
          />
        </ScrollView>
      </SafeAreaView>
    );
  }
  if (restaurantArea && showHome && state.screen === "LOGIN") {
    return (
      <SafeAreaView style={styles.container}>
        <NativeHeader />
        <RestaurantArea
          apiOrigin={API_URL}
          webOrigin={MOBILE_WEB_BASE_URL}
          onBack={() => {
            setRestaurantArea(false);
          }}
        />
      </SafeAreaView>
    );
  }
  const now = clock;
  const availableOfferList = state.offers.filter((offer): offer is AvailableCourierOffer =>
    Boolean(offer.expiresAt),
  );
  const canDisplayOfferList = state.screen === "AVAILABILITY" && state.available && approved;
  const backFromPassword = () => {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setState((prev) => ({
      ...prev,
      screen: prev.order ? screenForOrderStatus(prev.order.status) : "AVAILABILITY",
    }));
  };

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar style="light" backgroundColor={BRAND_COLORS.indigo} />
      <NativeHeader home={!restoring && !offline && state.screen === "LOGIN" && showHome} />

      <Modal
        visible={legalViewer !== null}
        animationType="slide"
        onRequestClose={() => {
          if (!legalViewerBusy) setLegalViewer(null);
        }}
      >
        <SafeAreaView style={styles.container}>
          {legalViewer ? (
            <ScrollView contentContainerStyle={styles.content}>
              <Text style={styles.sectionTitle}>
                Documento vigente · versión {legalViewer.document.version}
              </Text>
              <Text style={styles.bodyText} selectable>
                {legalViewer.document.content}
              </Text>
              {legalViewerError ? (
                <Text accessibilityRole="alert" style={styles.error}>
                  {legalViewerError}
                </Text>
              ) : null}
              {legalViewer.requirement || legalViewer.profile ? (
                <Button
                  title={
                    legalViewer.profile
                      ? "Autorizo el tratamiento de mis documentos"
                      : "Acepto esta versión para esta finalidad"
                  }
                  disabled={legalViewerBusy}
                  onPress={() => void acceptViewedDocument()}
                />
              ) : null}
              <Button
                title="Cerrar documento"
                disabled={legalViewerBusy}
                onPress={() => {
                  setLegalViewer(null);
                }}
              />
            </ScrollView>
          ) : null}
        </SafeAreaView>
      </Modal>
      {/* Con el teclado del PIN abierto, el primer toque en "Validar PIN" debe llegar al botón
          (no solo cerrar el teclado y redimensionar la vista), y arrastrar cierra el teclado. */}
      <ScrollView
        ref={mainScroll}
        contentContainerStyle={[styles.content, { paddingBottom: 24 + keyboardHeight }]}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode="on-drag"
      >
        {!restoring && state.screen !== "LOGIN" && state.screen !== "CHANGE_PASSWORD" ? (
          <View style={styles.card}>
            <Button
              title={
                legalReviewOpen
                  ? "Cerrar revisión de documentos"
                  : legalRequirements?.some(
                        (requirement) => requirement.current && !requirement.accepted,
                      )
                    ? "Revisar documentos pendientes"
                    : "Documentos y aceptaciones"
              }
              onPress={() => {
                setLegalReviewOpen(!legalReviewOpen);
                if (!legalReviewOpen) void loadLegalRequirements();
              }}
            />
            {legalReviewOpen ? (
              <>
                {legalRequirements === null ? (
                  <Text style={styles.bodyText}>
                    No pudimos confirmar el estado de tus documentos. Vuelve a abrir esta sección
                    para reintentar.
                  </Text>
                ) : legalRequirements.every((requirement) => requirement.accepted) ? (
                  <Text style={styles.bodyText}>No hay nuevas aceptaciones pendientes.</Text>
                ) : (
                  legalRequirements
                    .filter((requirement) => !requirement.accepted)
                    .map((requirement) => {
                      const title: Record<string, string> = {
                        TERMS_ACCEPTANCE: "Términos de uso",
                        ACCOUNT: "Tratamiento de datos de cuenta",
                        INTERNATIONAL_TRANSMISSION: "Transmisión internacional",
                        DOCUMENT_STORAGE: "Documentos de verificación",
                      };
                      return (
                        <Button
                          key={requirement.purpose}
                          title={`${title[requirement.purpose] ?? "Documento legal"} · ${requirement.current?.version ?? "No publicado"}`}
                          disabled={!requirement.current}
                          onPress={() => void reviewRequirement(requirement)}
                        />
                      );
                    })
                )}
                <Button
                  title="Leer aviso de privacidad"
                  onPress={() => void openPublicDocument("PRIVACY_NOTICE")}
                />
                <Button
                  title="Leer política de privacidad"
                  onPress={() => void openPublicDocument("PRIVACY_POLICY")}
                />
              </>
            ) : null}
          </View>
        ) : null}

        {state.available && foreground ? <KeepScreenAwake /> : null}
        {sharing && lastLocation !== null ? (
          <Text style={styles.locationBadge}>
            Compartiendo ubicación en vivo · hace{" "}
            {Math.max(0, Math.floor((now - lastLocation) / 1000))} s
          </Text>
        ) : null}
        {sharing && locationMessage ? (
          <Text style={styles.noticeBox}>{locationMessage}</Text>
        ) : null}
        {feedback ? (
          <Text accessibilityLiveRegion="polite" style={styles.error}>
            {feedback}
          </Text>
        ) : null}
        {restoring ? <Text accessibilityLiveRegion="polite">Cargando sesión…</Text> : null}
        {!restoring && offline ? (
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Sin conexión</Text>
            <Text>Tu sesión sigue guardada. Revisa la conexión y vuelve a intentar.</Text>
            <Button title="Reintentar" onPress={() => void sync()} />
            <Button title="Cerrar sesión" disabled={actionBusy} onPress={signOut} />
          </View>
        ) : null}

        {!restoring && !offline ? (
          <>
            {state.screen === "LOGIN" && showHome ? (
              <View style={styles.homeWrapper}>
                <View style={styles.homeCardsRow}>
                  <Pressable
                    style={styles.homeCard}
                    accessibilityRole="button"
                    accessibilityLabel="Pedir comida"
                    onPress={() => {
                      setCustomerMode("directory");
                    }}
                  >
                    <HomeGlyph name="food" />
                    <Text
                      style={styles.homeCardTitle}
                      numberOfLines={fontScale <= 1.15 ? 2 : undefined}
                      adjustsFontSizeToFit={fontScale <= 1.15}
                      minimumFontScale={0.9}
                    >
                      {"Pedir\ncomida"}
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.homeCard}
                    accessibilityRole="button"
                    accessibilityLabel="Seguir pedido"

                    onPress={() => {
                      setCustomerMode("tracking");
                    }}
                  >
                    <HomeGlyph name="tracking" />
                    <Text
                      style={styles.homeCardTitle}
                      numberOfLines={fontScale <= 1.15 ? 2 : undefined}
                      adjustsFontSizeToFit={fontScale <= 1.15}
                      minimumFontScale={0.9}
                    >
                      {"Seguir\npedido"}
                    </Text>
                  </Pressable>

                  <Pressable
                    style={styles.homeCard}
                    accessibilityRole="button"
                    accessibilityLabel="Soy domiciliario"
                    onPress={() => {
                      setFeedback("");
                      setAuthMode("login");
                      setShowHome(false);
                    }}
                  >
                    <HomeGlyph name="courier" />
                    <Text
                      style={styles.homeCardTitle}
                      numberOfLines={fontScale <= 1.15 ? 2 : undefined}
                      adjustsFontSizeToFit={fontScale <= 1.15}
                      minimumFontScale={0.9}
                    >
                      {"Soy\ndomiciliario"}
                    </Text>
                  </Pressable>
                </View>

                <Text style={styles.helperText}>Pide por WhatsApp directo a tu restaurante.</Text>
                <Button
                  title="Soy restaurante"
                  onPress={() => {
                    setRestaurantArea(true);
                  }}
                />

                <Pressable
                  style={styles.pillButton}
                  accessibilityRole="button"
                  accessibilityLabel="Iniciar sesión"
                  onPress={() => {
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
                    setFeedback("");
                    setAuthMode("register");
                    setShowHome(false);
                  }}
                >
                  <Text style={styles.secondaryLinkText}>Crear cuenta de domiciliario</Text>
                </Pressable>
                {MOBILE_WEB_BASE_URL ? (
                  <Button
                    title="Abrir la web para clientes y restaurantes"
                    onPress={() => {
                      openWebPath("/acceso?modo=registro");
                    }}
                  />
                ) : null}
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
                  accessibilityLabel="Correo o teléfono"
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="Correo o teléfono (+57...)"
                  placeholderTextColor={palette.muted}
                  value={phone}
                  onChangeText={setPhone}
                  style={styles.input}
                />
                <TextInput
                  placeholder={
                    authMode === "login" ? "Contraseña" : "Contraseña (mínimo 12 caracteres)"
                  }
                  placeholderTextColor={palette.muted}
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
                          style={[
                            styles.checkboxBox,
                            termsAccepted ? styles.checkboxBoxChecked : null,
                          ]}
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
                          onPress={() => {
                            showLegalDocument(termsDoc);
                          }}
                        >
                          <Text style={styles.legalLinkText}>
                            {termsDoc?.kind === "TERMS_COURIER"
                              ? "Leer términos para domiciliarios"
                              : "Leer términos generales"}
                          </Text>
                        </Pressable>
                      </View>
                    </View>

                    <View style={styles.consentBlock}>
                      <Pressable
                        testID="consent-privacy"
                        style={styles.consentRow}
                        accessibilityRole="checkbox"
                        accessibilityLabel="Autorizo el tratamiento de mis datos de cuenta según la autorización vigente. (Obligatorio)"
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
                          Autorizo el tratamiento de mis datos de cuenta según la autorización
                          vigente. (Obligatorio)
                          {privacyDoc ? ` Versión vigente: ${privacyDoc.version}` : ""}
                        </Text>
                      </Pressable>
                      <View style={styles.legalLinksRow}>
                        <Pressable
                          testID="legal-link-privacy-authorization"
                          style={styles.legalLinkButton}
                          accessibilityRole="link"
                          accessibilityLabel="Leer Autorización de Tratamiento"
                          onPress={() => {
                            showLegalDocument(privacyDoc);
                          }}
                        >
                          <Text style={styles.legalLinkText}>Leer Autorización de Tratamiento</Text>
                        </Pressable>
                        <Pressable
                          testID="legal-link-privacy-policy"
                          style={styles.legalLinkButton}
                          accessibilityRole="link"
                          accessibilityLabel="Leer Política de Privacidad"
                          onPress={() => void openPublicDocument("PRIVACY_POLICY")}
                        >
                          <Text style={styles.legalLinkText}>Leer Política de Privacidad</Text>
                        </Pressable>
                        <Pressable
                          testID="legal-link-privacy-notice"
                          style={styles.legalLinkButton}
                          accessibilityRole="link"
                          accessibilityLabel="Leer aviso de privacidad"
                          onPress={() => void openPublicDocument("PRIVACY_NOTICE")}
                        >
                          <Text style={styles.legalLinkText}>Leer aviso de privacidad</Text>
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
                          onPress={() => {
                            showLegalDocument(privacyDoc);
                          }}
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
                        accessibilityLabel="Autorizo el tratamiento de mis documentos de verificación. (Obligatorio)"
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
                          {sensitiveDataAccepted ? (
                            <Text style={styles.checkboxMark}>✓</Text>
                          ) : null}
                        </View>
                        <Text style={styles.consentLabel}>
                          Autorizo el tratamiento de mis documentos de verificación. (Obligatorio)
                          {sensitiveDoc ? ` Versión vigente: ${sensitiveDoc.version}` : ""}
                        </Text>
                      </Pressable>
                      <View style={styles.legalLinksRow}>
                        <Pressable
                          testID="legal-link-courier-terms"
                          style={styles.legalLinkButton}
                          accessibilityRole="link"
                          accessibilityLabel="Leer autorización de documentos de verificación"
                          onPress={() => {
                            showLegalDocument(sensitiveDoc);
                          }}
                        >
                          <Text style={styles.legalLinkText}>
                            Leer autorización de documentos de verificación
                          </Text>
                        </Pressable>
                      </View>
                    </View>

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
                    style={[
                      styles.primaryButton,
                      submittingAuth ? styles.primaryButtonDisabled : null,
                    ]}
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

            {state.screen === "CHANGE_PASSWORD" ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Cambia tu contraseña</Text>
                <Text>La nueva contraseña debe tener al menos 12 caracteres.</Text>
                <TextInput
                  accessibilityLabel="Contraseña actual"
                  placeholder="Contraseña actual"
                  secureTextEntry
                  value={currentPassword}
                  onChangeText={setCurrentPassword}
                  style={styles.input}
                />
                <TextInput
                  accessibilityLabel="Contraseña nueva"
                  placeholder="Contraseña nueva"
                  secureTextEntry
                  value={newPassword}
                  onChangeText={setNewPassword}
                  style={styles.input}
                />
                <TextInput
                  accessibilityLabel="Confirmar contraseña nueva"
                  placeholder="Confirmar contraseña"
                  secureTextEntry
                  value={confirmPassword}
                  onChangeText={setConfirmPassword}
                  style={styles.input}
                />
                <Button
                  title="Guardar contraseña"
                  disabled={
                    actionBusy ||
                    newPassword.length < 12 ||
                    !currentPassword ||
                    confirmPassword !== newPassword
                  }
                  onPress={changePassword}
                />
                {requiredPassword ? (
                  <Button title="Cerrar sesión" disabled={actionBusy} onPress={signOut} />
                ) : (
                  <Button title="Volver" onPress={backFromPassword} />
                )}
              </View>
            ) : null}

            {state.screen === "PROFILE" ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Completa tu perfil</Text>
                <TextInput
                  accessibilityLabel="Nombres"
                  placeholder="Nombres"
                  value={profileFirst}
                  onChangeText={setProfileFirst}
                  style={styles.input}
                />
                <TextInput
                  accessibilityLabel="Apellidos"
                  placeholder="Apellidos"
                  value={profileLast}
                  onChangeText={setProfileLast}
                  style={styles.input}
                />
                <Button
                  title={
                    profileDocKind === "CC"
                      ? "Documento: cédula de ciudadanía"
                      : "Documento: cédula de extranjería"
                  }
                  onPress={() => {
                    setProfileDocKind((kind) => (kind === "CC" ? "CE" : "CC"));
                  }}
                />
                <TextInput
                  accessibilityLabel="Número de documento"
                  placeholder="Número de documento"
                  keyboardType="number-pad"
                  value={profileDoc}
                  onChangeText={setProfileDoc}
                  style={styles.input}
                />
                {profileConsentRequired ? (
                  <Button
                    title="Leer y decidir sobre la autorización de documentos"
                    onPress={consentForProfile}
                    disabled={actionBusy}
                  />
                ) : null}
                <Button title="Guardar perfil" onPress={createProfile} disabled={actionBusy} />
                <Button title="Cerrar sesión" disabled={actionBusy} onPress={signOut} />
              </View>
            ) : null}

            {state.screen === "GEOLOCATION_CONSENT" ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Compartir tu ubicación con DOMIGOO</Text>
                {geoDocument ? (
                  <>
                    <Text style={styles.versionText}>
                      Consentimiento de geolocalización — Versión vigente: {geoDocument.version}
                    </Text>
                    <Button
                      title="Leer autorización de ubicación"
                      onPress={() => {
                        showLegalDocument(geoDocument);
                      }}
                    />
                  </>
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
                  Para recibir y realizar entregas necesitamos conocer tu ubicación en tiempo real
                  solo mientras tengas el turno activado o una entrega en curso. Cuando terminas el
                  turno, dejamos de recibir tu ubicación cuando no haya una entrega en curso. Solo
                  se comparte con la app abierta; puedes revocar tu autorización.
                </Text>
                <Text style={styles.bodyText}>
                  Puedes revocar la autorización de tu cuenta en Privacidad → Ubicación. Retirar el
                  permiso en los ajustes de tu teléfono detiene ese dispositivo, pero no revoca la
                  autorización de la cuenta.
                </Text>
                <View style={styles.switchRow}>
                  <Switch
                    accessibilityLabel="Autorizo compartir mi ubicación con DOMIGOO"
                    value={geoConsentBox}
                    onValueChange={setGeoConsentBox}
                    trackColor={{ false: BRAND_COLORS.silver, true: BRAND_COLORS.turquoise }}
                    thumbColor={palette.primary}
                  />
                  <Text style={styles.switchLabel}>
                    Autorizo de forma expresa a DOMIGOO a recolectar y tratar mi ubicación en tiempo
                    real según la autorización vigente indicada arriba.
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
                  Perfil: {PROFILE_LABELS[profileStatus] ?? "Sin confirmar"}
                </Text>
                <Text style={styles.bodyText}>
                  Estado: {state.available ? "Disponible" : "Desconectado"}
                </Text>
                {!approved ? <Text>Aún no estás aprobado para recibir ofertas.</Text> : null}
                <Button
                  title={verification ? "Ocultar registro" : "Completar registro"}
                  onPress={() => {
                    setVerification((prev) => !prev);
                  }}
                />
                <View style={!verification ? styles.hidden : undefined}>
                  <Verification
                    client={client}
                    openWebPath={openWebPath}
                    onUpdated={refreshProfile}
                    onSessionError={handleSessionError}
                  />
                </View>
                <Button
                  title="Actualizar estado del perfil"
                  disabled={actionBusy}
                  onPress={() => void runAction(refreshProfile)}
                />
                {approved ? (
                  <>
                    {state.hasGeolocationConsent &&
                    (!locationPermission || !deviceSharingEnabled) ? (
                      <>
                        <Text>
                          Sin ubicación: no recibirás ofertas. Comparte ubicación solo con la app
                          abierta durante tu turno o una entrega en curso.
                        </Text>
                        <Button
                          title="Activar ubicación en este teléfono"
                          disabled={actionBusy}
                          onPress={requestDeviceLocation}
                        />
                      </>
                    ) : null}
                  </>
                ) : null}
                <View style={styles.switchRow}>
                  <Switch
                    accessibilityLabel="Disponible para entregas"
                    disabled={actionBusy || !approved}
                    value={state.available && approved}
                    onValueChange={onToggleAvailable}
                  />
                  <Text style={styles.switchLabel}>Disponible para entregas</Text>
                </View>
                <View style={styles.privacySection}>
                  <Text style={styles.sectionTitle}>Configuración → Privacidad → Ubicación</Text>
                  {state.hasGeolocationConsent ? (
                    <Button
                      title="Revocar autorización de ubicación"
                      color={BRAND_COLORS.errorText}
                      onPress={() => void runAction(onRevokeGeolocation)}
                      disabled={actionBusy}
                    />
                  ) : (
                    <Button
                      title="Activar consentimiento de ubicación"
                      onPress={() => {
                        setState((prev) => ({ ...prev, screen: "GEOLOCATION_CONSENT" }));
                      }}
                    />
                  )}
                  <View style={styles.switchRow}>
                    <Switch
                      accessibilityLabel="Avisos sonoros"
                      value={offerSound}
                      onValueChange={(next) => {
                        offerSoundRef.current = next;
                        setOfferSound(next);
                        if (!next) player.pause();
                        void SecureStore.setItemAsync(SOUND_KEY, String(next)).catch(() => {
                          setFeedback("No pudimos guardar la preferencia de sonido.");
                        });
                      }}
                    />
                    <Text style={styles.switchLabel}>Avisos sonoros</Text>
                  </View>
                  <Button
                    title={account ? "Cerrar menú de cuenta" : "Mi cuenta"}
                    onPress={() => {
                      setAccount((prev) => !prev);
                    }}
                  />
                  {account ? (
                    <>
                      {foreground ? <NoticeCenter load={loadNotices} /> : null}
                      <Button
                        title="Cambiar contraseña"
                        onPress={() => {
                          setRequiredPassword(false);
                          setState((prev) => ({ ...prev, screen: "CHANGE_PASSWORD" }));
                        }}
                      />
                      <Button title="Cerrar sesión" disabled={actionBusy} onPress={signOut} />
                    </>
                  ) : null}
                </View>
              </View>
            ) : null}

            {canDisplayOfferList ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Ofertas disponibles</Text>
                <Text>
                  Mantén la app abierta para recibir ofertas. No recibes avisos con la pantalla
                  bloqueada o en segundo plano.
                </Text>
                {offerError ? <Text accessibilityLiveRegion="polite">{offerError}</Text> : null}
                {!availableOfferList.length ? <Text>Buscando ofertas para ti…</Text> : null}
                {availableOfferList.map((item) => {
                  const offer = sanitizeOfferForDisplay(item);
                  const expired = secondsLeft(item.expiresAt, now) === 0;
                  return (
                    <View style={styles.card} key={offer.id}>
                      <Text style={styles.sectionTitle}>
                        {new Intl.NumberFormat("es-CO", {
                          style: "currency",
                          currency: "COP",
                          maximumFractionDigits: 0,
                        }).format(offer.deliveryFeeCop)}{" "}
                        COP
                      </Text>
                      <Text>Recoger en: {offer.pickupAddress}</Text>
                      <Text>Entregar en: {offer.dropoffAddress}</Text>
                      <Text>
                        {expired
                          ? "Oferta vencida"
                          : `Vence en ${offerCountdown(item.expiresAt, now)}`}
                      </Text>
                      <Button
                        title="Aceptar"
                        onPress={() => {
                          onOffer(item, true);
                        }}
                        disabled={expired || actionBusy}
                      />
                      <Button
                        title="Rechazar"
                        onPress={() => {
                          onOffer(item, false);
                        }}
                        disabled={expired || actionBusy}
                      />
                    </View>
                  );
                })}
              </View>
            ) : null}

            {state.order &&
            state.screen !== "DONE" &&
            ["JOURNEY", "PIN_PICKUP", "PIN_DELIVERY"].includes(state.screen) ? (
              <View style={styles.card}>
                <Delivery
                  key={state.order.id}
                  order={state.order}
                  busy={actionBusy}
                  open={(url) => void openExternal(url)}
                  advance={advanceOrder}
                  cancel={cancelOrder}
                />
                {!state.order.pickupAddress ? (
                  <Button
                    title="Actualizar datos del pedido"
                    disabled={actionBusy}
                    onPress={loadActiveOrder}
                  />
                ) : null}
                {!state.hasGeolocationConsent ? (
                  <Button
                    title="Autorizar compartir ubicación"
                    onPress={() => {
                      setState((prev) => ({ ...prev, screen: "GEOLOCATION_CONSENT" }));
                    }}
                  />
                ) : (
                  <>
                    {!locationPermission || !deviceSharingEnabled ? (
                      <>
                        <Text>
                          La ubicación se comparte durante la entrega solo mientras tengas la app
                          abierta.
                        </Text>
                        <Button
                          title="Activar ubicación en este teléfono"
                          disabled={actionBusy}
                          onPress={requestDeviceLocation}
                        />
                      </>
                    ) : null}
                    <Button
                      title="Revocar autorización de ubicación"
                      onPress={() => void runAction(onRevokeGeolocation)}
                      disabled={actionBusy}
                    />
                  </>
                )}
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
                  maxLength={12}
                  value={pinDigits}
                  onChangeText={setPinDigits}
                  returnKeyType="done"
                  onFocus={() => {
                    pinFocused.current = true;
                    setTimeout(() => {
                      mainScroll.current?.scrollToEnd({ animated: true });
                    }, 450);
                  }}
                  onBlur={() => {
                    pinFocused.current = false;
                  }}
                  onSubmitEditing={() => {
                    if (!actionLocked.current && /^\d{4,12}$/.test(pinDigits)) {
                      onSubmitPin(state.screen === "PIN_PICKUP" ? "pickup" : "delivery");
                    }
                  }}
                  accessibilityLabel={
                    state.screen === "PIN_PICKUP" ? "PIN de recogida" : "PIN de entrega"
                  }
                  placeholder="PIN del pedido"
                  placeholderTextColor={palette.muted}
                  style={styles.input}
                />
                <Button
                  title="Validar PIN"
                  disabled={actionBusy || !/^\d{4,12}$/.test(pinDigits)}
                  color={BRAND_COLORS.indigo}
                  onPress={() => {
                    onSubmitPin(state.screen === "PIN_PICKUP" ? "pickup" : "delivery");
                  }}
                />
              </View>
            ) : null}

            {state.screen === "DONE" ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Entrega completada</Text>
                <Text style={styles.bodyText}>Pedido entregado correctamente.</Text>
                <Button
                  title="Volver a las ofertas"
                  onPress={() => {
                    setState((prev) => ({ ...prev, order: null, screen: "AVAILABILITY" }));
                  }}
                />
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function createStyles(palette: DesignPalette, layout: ReturnType<typeof homeLayout>) {
  return StyleSheet.create({
    container: {
      flex: 1,
      backgroundColor: palette.background,
    },
    content: {
      width: "100%",
      maxWidth: layout.maxWidth,
      alignSelf: "center",
      padding: layout.padding,
      paddingBottom: 24,
      gap: 14,
    },
    homeWrapper: { gap: 16, alignItems: "center" },
    homeCardsRow: {
      flexDirection: layout.stack ? "column" : "row",
      gap: layout.gap,
      width: "100%",
    },
    homeCard: {
      flex: 1,
      minWidth: 0,
      backgroundColor: palette.surface,
      borderRadius: layout.compact ? 14 : 18,
      borderWidth: 1,
      borderColor: palette.border,
      paddingVertical: layout.compact ? 14 : 18,
      paddingHorizontal: 3,
      alignItems: "center",
      justifyContent: "center",
      gap: 10,
      minHeight: layout.cardHeight,
      elevation: 2,
      shadowColor: BRAND_COLORS.indigo,
    },
    homeCardTitle: {
      color: palette.text,
      width: "100%",
      fontFamily: "DomigooMontserratBold",
      fontSize: layout.labelSize,
      lineHeight: layout.labelSize * 1.2,
      textAlign: "center",
    },
    noticeBox: {
      width: "100%",
      backgroundColor: palette.accentBackground,
      borderColor: BRAND_COLORS.turquoise,
      borderWidth: 1,
      borderRadius: BRAND_RADII.sm,
      padding: 12,
      color: palette.text,
      fontSize: 13,
    },
    pillButton: {
      width: "100%",
      minHeight: 52,
      borderRadius: BRAND_RADII.pill,
      backgroundColor: palette.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 20,
    },
    pillButtonText: {
      color: palette.onPrimary,
      fontSize: 16,
      fontWeight: "700",
    },
    primaryButton: {
      minHeight: 48,
      borderRadius: BRAND_RADII.sm,
      backgroundColor: palette.primary,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 14,
    },
    primaryButtonDisabled: {
      opacity: 0.45,
    },
    primaryButtonText: {
      color: palette.onPrimary,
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
      minHeight: 48,
      borderRadius: BRAND_RADII.sm,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      backgroundColor: palette.background,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 8,
      paddingVertical: 8,
    },
    authModeButtonActive: {
      backgroundColor: palette.primary,
      borderColor: palette.primary,
    },
    authModeButtonText: {
      color: palette.text,
      fontSize: 13,
      fontWeight: "700",
      textAlign: "center",
    },
    authModeButtonTextActive: {
      color: palette.onPrimary,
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
      minHeight: 48,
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
      minHeight: 48,
      justifyContent: "center",
      paddingVertical: 8,
      paddingHorizontal: 4,
      maxWidth: "100%",
    },
    legalLinkText: {
      color: palette.text,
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
      borderColor: palette.primary,
      backgroundColor: palette.background,
      alignItems: "center",
      justifyContent: "center",
      flexShrink: 0,
    },
    checkboxBoxChecked: {
      backgroundColor: palette.primary,
      borderColor: palette.primary,
    },
    checkboxMark: {
      color: palette.onPrimary,
      fontSize: 14,
      fontWeight: "700",
    },
    consentLabel: {
      flex: 1,
      flexShrink: 1,
      color: palette.text,
      fontSize: 13,
      lineHeight: 19,
    },
    helperText: {
      color: palette.muted,
      fontSize: 12,
      lineHeight: 17,
    },
    secondaryLink: {
      minHeight: 48,
      alignItems: "center",
      justifyContent: "center",
      paddingHorizontal: 12,
    },
    secondaryLinkText: {
      color: palette.text,
      fontSize: 15,
      fontWeight: "700",
    },
    sectionTitle: {
      fontFamily: "DomigooMontserratBold",
      fontSize: 16,
      fontWeight: "700",
      color: palette.text,
    },
    bodyText: {
      color: palette.text,
      fontSize: 14,
    },
    versionText: {
      color: palette.muted,
      fontSize: 13,
      fontWeight: "600",
    },
    retryRow: {
      gap: 8,
    },
    locationBadge: {
      backgroundColor: palette.successBg,
      color: palette.successText,
      padding: 10,
      borderRadius: BRAND_RADII.sm,
      fontWeight: "600",
    },
    card: {
      backgroundColor: palette.surface,
      borderWidth: 1,
      borderColor: palette.border,
      padding: 16,
      borderRadius: BRAND_RADII.md,
      gap: 12,
      width: "100%",
    },
    input: {
      minHeight: 48,
      borderWidth: 1,
      borderColor: palette.borderStrong,
      borderRadius: BRAND_RADII.sm,
      paddingHorizontal: 12,
      color: palette.text,
      backgroundColor: palette.surface,
      width: "100%",
    },
    switchRow: {
      flexDirection: "row",
      alignItems: "center",
      gap: 10,
      minHeight: 48,
      width: "100%",
    },
    switchLabel: {
      flex: 1,
      flexShrink: 1,
      color: palette.text,
    },
    buttonRow: {
      flexDirection: "row",
      justifyContent: "space-between",
      flexWrap: "wrap",
      gap: 12,
    },
    hidden: { display: "none" },
    privacySection: {
      marginTop: 12,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: palette.border,
      gap: 8,
    },
    error: {
      backgroundColor: palette.errorBg,
      color: palette.errorText,
      padding: 10,
      borderRadius: BRAND_RADII.sm,
      fontWeight: "600",
    },
  });
}
