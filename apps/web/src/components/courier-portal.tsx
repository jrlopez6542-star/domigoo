"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  Bell,
  BellOff,
  Bike,
  Home,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  ShieldCheck,
  UserCheck,
  XCircle,
} from "lucide-react";
import { callProxy, PASSWORD_CHANGE_REQUIRED_EVENT } from "@/lib/api-client";
import {
  assignmentExplanation,
  readAssignmentPolicy,
  type AssignmentPolicy,
} from "@/lib/assignment-transparency";
import {
  buildCourierWhatsAppHref,
  buildGoogleMapsDirectionsHref,
  buildTelHref,
  canCourierCancelOrder,
  canCourierSeeDropoffActions,
  canCourierSeePickupActions,
  COURIER_CANCEL_MAX_REASON_LENGTH,
  COURIER_CANCEL_SUCCESS_MESSAGE,
  formatPickupHeading,
  resolveCourierCancelError,
  validateCourierCancelReason,
} from "@/lib/courier-delivery-links";
import {
  COURIER_AVAILABILITY_SERVER_OFFLINE_NOTICE,
  COURIER_KEEP_SCREEN_OPEN_NOTICE,
  COURIER_LOCATION_UNAVAILABLE_NOTICE,
  COURIER_OFFERS_POLL_ERROR_MESSAGE,
  COURIER_SOUND_ENABLE_BUTTON,
  COURIER_SOUND_INACTIVE_NOTICE,
  COURIER_SOUND_MUTE_BUTTON,
  createCourierLiveLocationController,
  createCourierOfferAlertManager,
  createCourierOfferPoller,
  createCourierWakeLockController,
  createWebAudioTonePlayer,
  formatCourierLiveLocationStatus,
  formatOfferCountdown,
  readStoredSoundPreference,
  triggerCourierVibration,
  writeStoredSoundPreference,
  type CourierLiveLocationController,
  type CourierLiveLocationState,
  type CourierOfferAlertManager,
  type CourierOfferPoller,
  type CourierWakeLockController,
} from "@/lib/courier-live-alerts";
import { NOT_APPROVED_FOR_OFFERS_MESSAGE } from "@/lib/courier-onboarding";
import { orderStatusLabel } from "@/lib/order-status";
import { courierStatusLabel, pickActiveCourierOrder } from "@/lib/portal-helpers";
import {
  clearStoredActiveRole,
  getStoredActiveRole,
  ROLE_BASE_PATH,
  setStoredActiveRole,
} from "@/lib/role-session";
import { ChangePasswordForm, ForceChangePasswordScreen } from "./change-password-form";
import { CourierOnboardingSteps } from "./courier-onboarding-steps";
import { RoleAuthCard, type SessionUser } from "./role-auth-card";
import { RolePanelShell, type RoleNavItem } from "./role-panel-shell";
import { CourierRouteCard } from "./order-route";

export type CourierOrderView = {
  id: string;
  referenceCode?: string;
  status: string;
  restaurantName?: string | null;
  branchName?: string | null;
  pickupAddress?: string | null;
  restaurantPhone?: string | null;
  pickupLongitude?: number | null;
  pickupLatitude?: number | null;
  deliveryFeeCop?: number;
  paymentMethod?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  dropoffAddress?: string | null;
  dropoffLongitude?: number | null;
  dropoffLatitude?: number | null;
};

export type AvailableOfferItem = {
  offerId: string;
  orderId: string;
  referenceCode: string;
  restaurantName: string;
  branchName: string;
  pickupAddress: string;
  dropoffAddress: string;
  deliveryFeeCop: number;
  expiresAt: string;
};

type CourierContextValue = {
  sessionUser: SessionUser | null;
  statusMessage: string;
  errorMessage: string;
  busyAction: string | null;
  loggingOut: boolean;
  handleLogout: () => Promise<void>;
  // Perfil
  firstName: string;
  setFirstName: (v: string) => void;
  lastName: string;
  setLastName: (v: string) => void;
  documentType: string;
  setDocumentType: (v: string) => void;
  documentNumber: string;
  setDocumentNumber: (v: string) => void;
  courierId: string;
  courierStatus: string;
  handleCreateProfile: (e: FormEvent) => Promise<void>;
  loadMyProfile: () => Promise<void>;
  setStatusMessage: (v: string) => void;
  // Disponibilidad y ubicación
  availability: "AVAILABLE" | "OFFLINE";
  geoConsentActive: boolean;
  liveLocationState: CourierLiveLocationState;
  longitude: string;
  latitude: string;
  geoStatus: string;
  handleUseMyLocation: () => void;
  handleAvailability: (nextState: "AVAILABLE" | "OFFLINE") => Promise<void>;
  handleSendLocation: (e: FormEvent) => Promise<void>;
  // Avisos sonoros y reloj
  soundAlertsEnabled: boolean;
  handleEnableSoundAlerts: () => void;
  handleMuteSoundAlerts: () => void;
  clockTickMs: number;
  // Ofertas y Entrega
  availableOffers: AvailableOfferItem[];
  newOfferIds: ReadonlySet<string>;
  offersPollError: boolean;
  loadingOffers: boolean;
  loadAvailableOffers: () => Promise<void>;
  orderId: string;
  setOrderId: (v: string) => void;
  pickupPin: string;
  setPickupPin: (v: string) => void;
  deliveryPin: string;
  setDeliveryPin: (v: string) => void;
  orderView: CourierOrderView | null;
  handleAcceptOffer: (targetOfferId: string) => Promise<void>;
  handleDeclineOffer: (targetOfferId: string) => Promise<void>;
  loadMyActiveOrder: () => Promise<void>;
  handleJourneyStep: (action: "arrive-pickup" | "at-pickup" | "at-dropoff") => Promise<void>;
  handleVerifyPin: (kind: "pickup-pin" | "delivery-pin", pin: string) => Promise<void>;
  handleCancelActiveOrder: (reason: string) => Promise<boolean>;
};

const CourierContext = createContext<CourierContextValue | null>(null);

const COURIER_NAV_ITEMS: RoleNavItem[] = [
  {
    href: "/domiciliario",
    label: "Inicio",
    shortLabel: "Inicio",
    icon: <Home size={18} />,
    testId: "nav-domiciliario-inicio",
  },
  {
    href: "/domiciliario/perfil",
    label: "Mi perfil y documentos",
    shortLabel: "Perfil",
    icon: <UserCheck size={18} />,
    testId: "nav-domiciliario-perfil",
  },
  {
    href: "/domiciliario/ubicacion",
    label: "Disponibilidad y ubicación",
    shortLabel: "Ubicación",
    icon: <MapPin size={18} />,
    testId: "nav-domiciliario-ubicacion",
  },
  {
    href: "/domiciliario/entrega",
    label: "Entrega en curso",
    shortLabel: "Entrega",
    icon: <Bike size={18} />,
    testId: "nav-domiciliario-entrega",
  },
  {
    href: "/domiciliario/cuenta",
    label: "Mi cuenta",
    shortLabel: "Cuenta",
    icon: <ShieldCheck size={18} />,
    testId: "nav-domiciliario-cuenta",
  },
];

export function CourierPortalShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);

  // Perfil de domiciliario
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [documentType, setDocumentType] = useState("CC");
  const [documentNumber, setDocumentNumber] = useState("");
  const [courierId, setCourierId] = useState("");
  const [courierStatus, setCourierStatus] = useState("");

  // Disponibilidad y ubicación
  const [availability, setAvailability] = useState<"AVAILABLE" | "OFFLINE">("OFFLINE");
  const [geoConsentActive, setGeoConsentActive] = useState(false);
  const [liveLocationState, setLiveLocationState] = useState<CourierLiveLocationState>({
    active: false,
    sending: false,
    lastSentAtMs: null,
    unavailable: false,
  });
  const [longitude, setLongitude] = useState("-73.9130");
  const [latitude, setLatitude] = useState("4.9660");
  const [geoStatus, setGeoStatus] = useState<string>(
    "Sin ubicación capturada todavía (Tocancipá por defecto).",
  );

  // Avisos sonoros y reloj de cuenta regresiva
  const [soundAlertsEnabled, setSoundAlertsEnabled] = useState(false);
  const [clockTickMs, setClockTickMs] = useState<number>(() => Date.now());

  // Oferta y pedido
  const [availableOffers, setAvailableOffers] = useState<AvailableOfferItem[]>([]);
  const [newOfferIds, setNewOfferIds] = useState<Set<string>>(() => new Set());
  const [offersPollError, setOffersPollError] = useState(false);
  const [loadingOffers, setLoadingOffers] = useState(false);
  const [orderId, setOrderId] = useState("");
  const [pickupPin, setPickupPin] = useState("");
  const [deliveryPin, setDeliveryPin] = useState("");
  const [orderView, setOrderView] = useState<CourierOrderView | null>(null);

  // Refs para controladores en vivo (ORDEN 060)
  const soundEnabledRef = useRef(false);
  const availabilityRef = useRef<"AVAILABLE" | "OFFLINE">("OFFLINE");
  const hasActiveServiceRef = useRef(false);
  const hasActiveService =
    orderView !== null &&
    ["ACCEPTED", "ARRIVING_PICKUP", "AT_PICKUP", "PICKED_UP", "AT_DROPOFF"].includes(
      orderView.status,
    );
  const geoConsentActiveRef = useRef(false);
  const sessionActiveRef = useRef(false);
  const baseTitleRef = useRef("DOMIGOO");
  const tonePlayerRef = useRef<ReturnType<typeof createWebAudioTonePlayer> | null>(null);
  const alertManagerRef = useRef<CourierOfferAlertManager | null>(null);
  const offerPollerRef = useRef<CourierOfferPoller | null>(null);
  const wakeLockRef = useRef<CourierWakeLockController | null>(null);
  const liveLocationRef = useRef<CourierLiveLocationController | null>(null);

  useEffect(() => {
    soundEnabledRef.current = soundAlertsEnabled;
  }, [soundAlertsEnabled]);

  useEffect(() => {
    availabilityRef.current = availability;
  }, [availability]);

  useEffect(() => {
    geoConsentActiveRef.current = geoConsentActive;
  }, [geoConsentActive]);

  useEffect(() => {
    sessionActiveRef.current = Boolean(sessionUser && !sessionUser.mustChangePassword);
  }, [sessionUser]);

  useEffect(() => {
    const storedSound = readStoredSoundPreference();
    soundEnabledRef.current = storedSound;
    setSoundAlertsEnabled(storedSound);
    if (typeof document !== "undefined" && document.title.trim()) {
      baseTitleRef.current = document.title;
    }
    tonePlayerRef.current = createWebAudioTonePlayer();
  }, []);

  useEffect(() => {
    let active = true;
    let redirected = false;
    const storedRole = getStoredActiveRole();
    callProxy<SessionUser>("auth/me", "GET")
      .then((user) => {
        if (!active || !user.id) {
          return;
        }
        if (storedRole && storedRole !== "COURIER") {
          redirected = true;
          router.replace(ROLE_BASE_PATH[storedRole]);
          return;
        }
        setStoredActiveRole("COURIER");
        setSessionUser(user);
      })
      .catch(() => {
        if (active) {
          clearStoredActiveRole();
          setSessionUser(null);
        }
      })
      .finally(() => {
        if (active && !redirected) {
          setCheckingSession(false);
        }
      });
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!checkingSession && !sessionUser && pathname !== "/domiciliario") {
      router.replace("/domiciliario");
    }
  }, [checkingSession, sessionUser, pathname, router]);

  const loadMyProfile = useCallback(async () => {
    try {
      const data = await callProxy<{
        id: string;
        status: string;
        firstName: string;
        lastName: string;
      }>("couriers/me", "GET");
      const raw: Partial<typeof data> = data;
      setCourierId(typeof raw.id === "string" ? raw.id : "");
      setFirstName(typeof raw.firstName === "string" ? raw.firstName : "");
      setLastName(typeof raw.lastName === "string" ? raw.lastName : "");
      setCourierStatus(typeof raw.status === "string" ? raw.status : "");
    } catch (err) {
      if (err instanceof Error && "status" in err && (err as { status?: unknown }).status === 404) {
        setCourierId("");
        setCourierStatus("");
      }
    }
  }, []);

  const loadGeoConsentStatus = useCallback(async () => {
    try {
      const data = await callProxy<{ active?: boolean }>(
        "consents/current?purpose=GEOLOCATION",
        "GET",
      );
      if (typeof data.active === "boolean") {
        geoConsentActiveRef.current = data.active;
        setGeoConsentActive(data.active);
      }
    } catch {
      // En entornos sin documento legal publicado o mocks parciales mantenemos el estado actual.
    }
  }, []);

  const fetchOffersStrict = useCallback(async () => {
    setLoadingOffers(true);
    try {
      const data = await callProxy<{ offers?: AvailableOfferItem[] }>("offers/available", "GET");
      const list = Array.isArray(data.offers) ? data.offers : [];
      setAvailableOffers(list);
      setClockTickMs(Date.now());
      if (availabilityRef.current === "AVAILABLE") {
        alertManagerRef.current?.syncOffers(list);
      }
    } finally {
      setLoadingOffers(false);
    }
  }, []);

  const loadAvailableOffers = useCallback(async () => {
    try {
      await fetchOffersStrict();
      setOffersPollError(false);
    } catch {
      // En mocks parciales o sin perfil aún, mantenemos la lista actual.
    }
  }, [fetchOffersStrict]);

  const loadMyActiveOrder = useCallback(async () => {
    try {
      const data = await callProxy<{ orders?: CourierOrderView[] }>("orders/mine", "GET");
      const list = Array.isArray(data.orders) ? data.orders : [];
      const activeOrder = pickActiveCourierOrder(list);
      if (activeOrder) {
        setOrderId(activeOrder.id);
        setOrderView(activeOrder);
      } else {
        setOrderId("");
        setOrderView(null);
      }
    } catch {
      // Mantiene el estado actual si aún no tiene perfil o falla la consulta.
    }
  }, []);

  useEffect(() => {
    function handlePasswordChangeRequired() {
      setSessionUser((prev) => (prev ? { ...prev, mustChangePassword: true } : prev));
    }
    window.addEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, handlePasswordChangeRequired);
    return () => {
      window.removeEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, handlePasswordChangeRequired);
    };
  }, []);

  // Controladores de alertas, sondeo cada 10 s, Wake Lock y ubicación en vivo cada 30 s (ORDEN 060)
  useEffect(() => {
    if (!sessionUser || sessionUser.mustChangePassword) {
      return;
    }

    const subscribeVisibility = (listener: () => void) => {
      if (typeof document === "undefined") {
        return () => undefined;
      }
      document.addEventListener("visibilitychange", listener);
      return () => {
        document.removeEventListener("visibilitychange", listener);
      };
    };
    const isVisible = () =>
      typeof document === "undefined" || document.visibilityState === "visible";

    const alertManager = createCourierOfferAlertManager({
      isSoundEnabled: () => soundEnabledRef.current,
      playSound: () => {
        tonePlayerRef.current?.play();
      },
      vibrate: () => {
        triggerCourierVibration();
      },
      getBaseTitle: () => baseTitleRef.current,
      setDocumentTitle: (nextTitle) => {
        if (typeof document !== "undefined") {
          document.title = nextTitle;
        }
      },
      onNewOffers: (ids) => {
        setNewOfferIds((prev) => {
          const next = new Set(prev);
          for (const id of ids) {
            next.add(id);
          }
          return next;
        });
      },
    });
    alertManagerRef.current = alertManager;

    const poller = createCourierOfferPoller({
      runFetch: fetchOffersStrict,
      shouldPoll: () => sessionActiveRef.current && availabilityRef.current === "AVAILABLE",
      isVisible,
      subscribeVisibility,
      onErrorStateChange: (hasError) => {
        setOffersPollError(hasError);
      },
    });
    offerPollerRef.current = poller;

    const wakeLock = createCourierWakeLockController({
      isActive: () => sessionActiveRef.current && availabilityRef.current === "AVAILABLE",
      isVisible,
      subscribeVisibility,
    });
    wakeLockRef.current = wakeLock;

    const liveLocation = createCourierLiveLocationController({
      shouldSend: () =>
        sessionActiveRef.current &&
        (availabilityRef.current === "AVAILABLE" || hasActiveServiceRef.current) &&
        geoConsentActiveRef.current,
      sendLocation: async (coords) => {
        await callProxy<{ recorded: true }>("couriers/me/location", "POST", coords);
      },
      onConsentRevoked: () => {
        geoConsentActiveRef.current = false;
        setGeoConsentActive(false);
      },
      onAvailabilityInactive: () => {
        hasActiveServiceRef.current = false;
        availabilityRef.current = "OFFLINE";
        setAvailability("OFFLINE");
        offerPollerRef.current?.sync();
        void wakeLockRef.current?.sync();
        alertManagerRef.current?.reset();
        setOffersPollError(false);
        setNewOfferIds(new Set());
        setLiveLocationState((prev) => ({
          ...prev,
          active: false,
          sending: false,
          unavailable: false,
        }));
        setStatusMessage(COURIER_AVAILABILITY_SERVER_OFFLINE_NOTICE);
      },
      onStateChange: (nextState) => {
        setLiveLocationState(nextState);
        if (nextState.lastSentAtMs !== null) {
          setClockTickMs(Date.now());
        }
      },
    });
    liveLocationRef.current = liveLocation;

    void loadMyProfile();
    void loadGeoConsentStatus();
    void loadAvailableOffers();
    void loadMyActiveOrder();
    poller.sync();
    void wakeLock.sync();
    liveLocation.sync();

    return () => {
      poller.stop();
      offerPollerRef.current = null;
      void wakeLock.stop();
      wakeLockRef.current = null;
      liveLocation.stop();
      liveLocationRef.current = null;
      alertManager.reset();
      alertManagerRef.current = null;
      setOffersPollError(false);
      setNewOfferIds(new Set());
    };
  }, [
    sessionUser,
    loadMyProfile,
    loadGeoConsentStatus,
    loadAvailableOffers,
    loadMyActiveOrder,
    fetchOffersStrict,
  ]);

  // Sincroniza poller, Wake Lock y ubicación en vivo al cambiar disponibilidad o consentimiento
  useEffect(() => {
    if (!sessionUser || sessionUser.mustChangePassword) {
      return;
    }
    if (availability === "AVAILABLE") {
      offerPollerRef.current?.sync();
      void offerPollerRef.current?.triggerNow();
      void wakeLockRef.current?.sync();
      liveLocationRef.current?.sync();
    } else {
      offerPollerRef.current?.sync();
      void wakeLockRef.current?.sync();
      liveLocationRef.current?.sync();
      alertManagerRef.current?.reset();
      setOffersPollError(false);
      setNewOfferIds(new Set());
    }
  }, [sessionUser, availability, geoConsentActive]);

  useEffect(() => {
    hasActiveServiceRef.current = hasActiveService;
    liveLocationRef.current?.sync();
  }, [hasActiveService, orderView?.status]);

  // Reloj de 1 s para cuentas regresivas de ofertas («Vence en mm:ss») y «última hace Xs»
  const needsTick =
    availableOffers.some((offer) => Boolean(offer.expiresAt)) ||
    (liveLocationState.active && liveLocationState.lastSentAtMs !== null);

  useEffect(() => {
    if (!needsTick) {
      return;
    }
    setClockTickMs(Date.now());
    const id = setInterval(() => {
      setClockTickMs(Date.now());
      alertManagerRef.current?.pruneExpired();
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [needsTick]);

  const handleEnableSoundAlerts = useCallback(() => {
    setErrorMessage("");
    if (!tonePlayerRef.current) {
      tonePlayerRef.current = createWebAudioTonePlayer();
    }
    tonePlayerRef.current.play();
    writeStoredSoundPreference(true);
    soundEnabledRef.current = true;
    setSoundAlertsEnabled(true);
    setStatusMessage("Avisos sonoros activados.");
  }, []);

  const handleMuteSoundAlerts = useCallback(() => {
    setErrorMessage("");
    writeStoredSoundPreference(false);
    soundEnabledRef.current = false;
    setSoundAlertsEnabled(false);
    setStatusMessage("Avisos sonoros silenciados.");
  }, []);

  const handleAuthenticated = useCallback((user: SessionUser) => {
    setStoredActiveRole("COURIER");
    setSessionUser(user);
  }, []);

  const handleLoggedOut = useCallback(() => {
    offerPollerRef.current?.stop();
    void wakeLockRef.current?.stop();
    liveLocationRef.current?.stop();
    alertManagerRef.current?.reset();
    clearStoredActiveRole();
    setSessionUser(null);
    setCourierId("");
    setCourierStatus("");
    setFirstName("");
    setLastName("");
    setAvailableOffers([]);
    setNewOfferIds(new Set());
    setOffersPollError(false);
    setOrderView(null);
    availabilityRef.current = "OFFLINE";
    setAvailability("OFFLINE");
    geoConsentActiveRef.current = false;
    setGeoConsentActive(false);
    setLiveLocationState({
      active: false,
      sending: false,
      lastSentAtMs: null,
      unavailable: false,
    });
  }, []);

  const handleLogout = useCallback(async () => {
    clearStoredActiveRole();
    setLoggingOut(true);
    try {
      await callProxy<unknown>("auth/logout", "POST");
    } catch {
      // Limpiamos sesión local aunque falle la revocación remota.
    } finally {
      handleLoggedOut();
      setLoggingOut(false);
      router.replace("/domiciliario");
    }
  }, [handleLoggedOut, router]);

  async function runAction(label: string, fn: () => Promise<void>) {
    setErrorMessage("");
    setStatusMessage("");
    setBusyAction(label);
    try {
      await fn();
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "Ocurrió un error inesperado.");
    } finally {
      setBusyAction(null);
    }
  }

  function handleUseMyLocation() {
    setErrorMessage("");
    setStatusMessage("");
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setErrorMessage("Tu navegador no soporta geolocalización.");
      return;
    }
    setBusyAction("geo");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = pos.coords.longitude.toFixed(6);
        const lat = pos.coords.latitude.toFixed(6);
        setLongitude(lng);
        setLatitude(lat);
        setGeoStatus(`Ubicación capturada: ${lat}, ${lng}`);
        setStatusMessage("Ubicación obtenida desde tu dispositivo.");
        setBusyAction(null);
      },
      (err) => {
        setErrorMessage(
          err.code === err.PERMISSION_DENIED
            ? "Permiso de ubicación denegado. Actívalo en tu navegador para compartir tu posición."
            : "No pudimos obtener tu ubicación actual. Verifica el GPS e intenta de nuevo.",
        );
        setBusyAction(null);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  async function handleCreateProfile(e: FormEvent) {
    e.preventDefault();
    await runAction("profile", async () => {
      const data = await callProxy<{ id: string; status: string }>("couriers", "POST", {
        firstName,
        lastName,
        documentType,
        documentNumber,
      });
      setCourierId(data.id);
      setCourierStatus(data.status);
      setStatusMessage(`Perfil de domiciliario creado (${courierStatusLabel(data.status)}).`);
    });
  }

  async function handleAvailability(nextState: "AVAILABLE" | "OFFLINE") {
    await runAction("availability", async () => {
      const data = await callProxy<{ state: "AVAILABLE" | "OFFLINE" }>(
        "couriers/me/availability",
        "POST",
        { state: nextState },
      );
      if (data.state === "AVAILABLE") {
        // La API solo permite AVAILABLE con consentimiento de geolocalización vigente.
        geoConsentActiveRef.current = true;
        setGeoConsentActive(true);
      }
      availabilityRef.current = data.state;
      setAvailability(data.state);
      setStatusMessage(
        data.state === "AVAILABLE"
          ? "Ahora estás disponible para recibir domicilios."
          : "Pasaste a estado desconectado.",
      );
    });
  }

  async function handleSendLocation(e: FormEvent) {
    e.preventDefault();
    await runAction("location", async () => {
      await callProxy<{ recorded: true }>("couriers/me/location", "POST", {
        longitude: Number(longitude),
        latitude: Number(latitude),
      });
      const nowMs = Date.now();
      setClockTickMs(nowMs);
      setLiveLocationState((prev) => ({
        ...prev,
        lastSentAtMs: nowMs,
        unavailable: false,
      }));
      setStatusMessage("Ubicación reportada correctamente.");
    });
  }

  async function handleAcceptOffer(targetOfferId: string) {
    if (!targetOfferId.trim()) {
      return;
    }
    const matchedOffer = availableOffers.find((item) => item.offerId === targetOfferId);
    await runAction(`accept-${targetOfferId}`, async () => {
      const res = await fetch(
        `/api/proxy/offers/${encodeURIComponent(targetOfferId.trim())}/accept`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "idempotency-key": `web-${targetOfferId.trim()}-${String(Date.now())}`,
          },
          body: JSON.stringify({}),
        },
      );
      const data = (await res.json().catch(() => ({}))) as {
        message?: string;
        orderId?: string;
        status?: string;
        orderStatus?: string;
      };
      if (!res.ok) {
        throw new Error(data.message ?? `Error ${String(res.status)}`);
      }
      setAvailableOffers((prev) => prev.filter((item) => item.offerId !== targetOfferId));
      alertManagerRef.current?.markOfferHandled(targetOfferId);
      setNewOfferIds((prev) => {
        if (!prev.has(targetOfferId)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(targetOfferId);
        return next;
      });
      if (data.orderId) {
        setOrderId(data.orderId);
        try {
          const loaded = await callProxy<CourierOrderView>(
            `orders/${encodeURIComponent(data.orderId)}`,
            "GET",
          );
          setOrderView({
            ...loaded,
            ...(!loaded.referenceCode && matchedOffer?.referenceCode
              ? { referenceCode: matchedOffer.referenceCode }
              : {}),
            ...(!loaded.restaurantName && matchedOffer?.restaurantName
              ? { restaurantName: matchedOffer.restaurantName }
              : {}),
            ...(!loaded.branchName && matchedOffer?.branchName
              ? { branchName: matchedOffer.branchName }
              : {}),
            ...(!loaded.pickupAddress && matchedOffer?.pickupAddress
              ? { pickupAddress: matchedOffer.pickupAddress }
              : {}),
            ...(!loaded.dropoffAddress && matchedOffer?.dropoffAddress
              ? { dropoffAddress: matchedOffer.dropoffAddress }
              : {}),
          });
        } catch {
          setOrderView({
            id: data.orderId,
            ...(matchedOffer?.referenceCode ? { referenceCode: matchedOffer.referenceCode } : {}),
            ...(matchedOffer?.restaurantName
              ? { restaurantName: matchedOffer.restaurantName }
              : {}),
            ...(matchedOffer?.branchName ? { branchName: matchedOffer.branchName } : {}),
            ...(matchedOffer?.pickupAddress ? { pickupAddress: matchedOffer.pickupAddress } : {}),
            ...(matchedOffer?.dropoffAddress
              ? { dropoffAddress: matchedOffer.dropoffAddress }
              : {}),
            ...(matchedOffer?.deliveryFeeCop !== undefined
              ? { deliveryFeeCop: matchedOffer.deliveryFeeCop }
              : {}),
            status: data.orderStatus ?? data.status ?? "ACCEPTED",
          });
        }
      }
      setStatusMessage(
        `Oferta aceptada (${orderStatusLabel(data.orderStatus ?? data.status ?? "ACCEPTED")}).`,
      );
      router.push("/domiciliario/entrega");
    });
  }

  async function handleDeclineOffer(targetOfferId: string) {
    if (!targetOfferId.trim()) {
      return;
    }
    await runAction(`decline-${targetOfferId}`, async () => {
      await callProxy<{ status: string }>(
        `offers/${encodeURIComponent(targetOfferId.trim())}/decline`,
        "POST",
        {},
      );
      setAvailableOffers((prev) => prev.filter((item) => item.offerId !== targetOfferId));
      alertManagerRef.current?.markOfferHandled(targetOfferId);
      setNewOfferIds((prev) => {
        if (!prev.has(targetOfferId)) {
          return prev;
        }
        const next = new Set(prev);
        next.delete(targetOfferId);
        return next;
      });
      setStatusMessage("Oferta rechazada.");
    });
  }

  async function handleJourneyStep(action: "arrive-pickup" | "at-pickup" | "at-dropoff") {
    if (!orderId.trim()) {
      setErrorMessage("Primero acepta una oferta disponible para tener un pedido activo.");
      return;
    }
    await runAction(action, async () => {
      const data = await callProxy<{ status: string }>(
        `orders/${encodeURIComponent(orderId.trim())}/${action}`,
        "POST",
        {},
      );
      setStatusMessage(`Estado actualizado: ${orderStatusLabel(data.status)}.`);
      const updated = await callProxy<CourierOrderView>(
        `orders/${encodeURIComponent(orderId.trim())}`,
        "GET",
      );
      setOrderView(updated);
    });
  }

  async function handleVerifyPin(kind: "pickup-pin" | "delivery-pin", pin: string) {
    if (!orderId.trim() || !pin.trim()) {
      setErrorMessage("Ingresa el PIN y asegúrate de tener un pedido activo.");
      return;
    }
    await runAction(kind, async () => {
      const data = await callProxy<{ status: string }>(
        `orders/${encodeURIComponent(orderId.trim())}/${kind}`,
        "POST",
        { pin: pin.trim() },
      );
      setStatusMessage(`PIN verificado. Nuevo estado: ${orderStatusLabel(data.status)}.`);
      const updated = await callProxy<CourierOrderView>(
        `orders/${encodeURIComponent(orderId.trim())}`,
        "GET",
      );
      setOrderView(updated);
    });
  }

  async function handleCancelActiveOrder(rawReason: string): Promise<boolean> {
    const activeOrderId = orderId.trim() || orderView?.id.trim() || "";
    if (!activeOrderId) {
      setErrorMessage("No hay un pedido activo para cancelar.");
      return false;
    }
    const validation = validateCourierCancelReason(rawReason);
    if (!validation.ok) {
      setErrorMessage(validation.message);
      return false;
    }
    setErrorMessage("");
    setStatusMessage("");
    setBusyAction("cancel-order");
    try {
      await callProxy<{ status: string }>(
        `orders/${encodeURIComponent(activeOrderId)}/cancel`,
        "POST",
        { reason: validation.reason },
      );
      setOrderId("");
      setOrderView(null);
      setPickupPin("");
      setDeliveryPin("");
      setStatusMessage(COURIER_CANCEL_SUCCESS_MESSAGE);
      void loadAvailableOffers();
      router.push("/domiciliario");
      return true;
    } catch (err) {
      setErrorMessage(resolveCourierCancelError(err));
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  if (checkingSession) {
    return (
      <div className="dg-card">
        <p className="dg-muted" style={{ margin: 0 }}>
          Verificando sesión de domiciliario...
        </p>
      </div>
    );
  }

  if (!sessionUser) {
    if (pathname !== "/domiciliario") {
      return (
        <div className="dg-card">
          <p className="dg-muted" style={{ margin: 0 }}>
            Redirigiendo al acceso de domiciliario...
          </p>
        </div>
      );
    }
    return (
      <div className="dg-stack">
        <div className="dg-card">
          <span className="dg-badge" style={{ marginBottom: "8px" }}>
            Soy domiciliario · Tocancipá
          </span>
          <h1 style={{ margin: "4px 0 8px", fontSize: "clamp(1.4rem, 3vw, 1.9rem)" }}>
            Tu espacio de domiciliario en DOMIGOO
          </h1>
          <p className="dg-muted" style={{ margin: 0 }}>
            Inicia sesión o regístrate para completar tu perfil, activar tu disponibilidad y
            gestionar tus entregas.
          </p>
        </div>

        <RoleAuthCard
          accountRole="COURIER"
          roleTitle="Acceso de domiciliario"
          roleSubtitle="Ingresa con tu celular (+57...) o correo electrónico para trabajar en Tocancipá."
          identifierPlaceholder="+573001234567"
          sessionUser={sessionUser}
          onAuthenticated={handleAuthenticated}
          onLoggedOut={handleLoggedOut}
        />
      </div>
    );
  }

  if (sessionUser.mustChangePassword) {
    return (
      <ForceChangePasswordScreen
        roleTitle="DOMIGOO · Domiciliario"
        sessionUser={sessionUser}
        onCompleted={() => {
          setSessionUser((prev) => (prev ? { ...prev, mustChangePassword: false } : prev));
          setStatusMessage("Contraseña actualizada. Ya puedes continuar.");
        }}
        onLogout={() => {
          void handleLogout();
        }}
        loggingOut={loggingOut}
      />
    );
  }

  return (
    <CourierContext.Provider
      value={{
        sessionUser,
        statusMessage,
        errorMessage,
        busyAction,
        loggingOut,
        handleLogout,
        firstName,
        setFirstName,
        lastName,
        setLastName,
        documentType,
        setDocumentType,
        documentNumber,
        setDocumentNumber,
        courierId,
        courierStatus,
        handleCreateProfile,
        loadMyProfile,
        setStatusMessage,
        availability,
        geoConsentActive,
        liveLocationState,
        longitude,
        latitude,
        geoStatus,
        handleUseMyLocation,
        handleAvailability,
        handleSendLocation,
        soundAlertsEnabled,
        handleEnableSoundAlerts,
        handleMuteSoundAlerts,
        clockTickMs,
        availableOffers,
        newOfferIds,
        offersPollError,
        loadingOffers,
        loadAvailableOffers,
        orderId,
        setOrderId,
        pickupPin,
        setPickupPin,
        deliveryPin,
        setDeliveryPin,
        orderView,
        handleAcceptOffer,
        handleDeclineOffer,
        loadMyActiveOrder,
        handleJourneyStep,
        handleVerifyPin,
        handleCancelActiveOrder,
      }}
    >
      <RolePanelShell
        roleBadge="Domiciliario"
        roleHeading="Portal de Domiciliarios"
        navItems={COURIER_NAV_ITEMS}
        sessionUser={sessionUser}
        onLogout={() => void handleLogout()}
        loggingOut={loggingOut}
      >
        {statusMessage ? (
          <div role="status" aria-live="polite" className="dg-alert dg-alert--success">
            {statusMessage}
          </div>
        ) : null}

        {errorMessage ? (
          <div role="alert" aria-live="polite" className="dg-alert dg-alert--error">
            {errorMessage}
          </div>
        ) : null}

        {children}
      </RolePanelShell>
    </CourierContext.Provider>
  );
}

function useCourierPortal() {
  const ctx = useContext(CourierContext);
  if (!ctx) {
    throw new Error("useCourierPortal debe usarse dentro de CourierPortalShell");
  }
  return ctx;
}

function CourierAvailableOffersSection() {
  const {
    sessionUser,
    availability,
    liveLocationState,
    soundAlertsEnabled,
    handleEnableSoundAlerts,
    handleMuteSoundAlerts,
    clockTickMs,
    busyAction,
    availableOffers,
    newOfferIds,
    offersPollError,
    loadingOffers,
    loadAvailableOffers,
    handleAcceptOffer,
    handleDeclineOffer,
  } = useCourierPortal();

  const liveLocationStatusText = formatCourierLiveLocationStatus(
    liveLocationState.lastSentAtMs,
    clockTickMs,
  );

  return (
    <section
      className="dg-card"
      aria-labelledby="courier-offers-title"
      data-testid="courier-offers-section"
    >
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          gap: "12px",
          flexWrap: "wrap",
          marginBottom: "12px",
        }}
      >
        <div>
          <h2 id="courier-offers-title" style={{ margin: 0 }}>
            Ofertas disponibles
          </h2>
          <p className="dg-muted" style={{ margin: "4px 0 0", fontSize: "0.875rem" }}>
            {availability === "AVAILABLE"
              ? "Actualización automática cada 10 s mientras estés disponible."
              : "Conéctate como Disponible para buscar ofertas automáticamente cada 10 s."}
          </p>
        </div>
        <button
          type="button"
          className="dg-btn dg-btn--secondary"
          data-testid="courier-refresh-offers"
          style={{ minHeight: "44px", minWidth: "44px" }}
          disabled={!sessionUser || loadingOffers}
          onClick={() => {
            void loadAvailableOffers();
          }}
        >
          {loadingOffers ? "Actualizando..." : "Actualizar"}
        </button>
      </div>

      {/* ORDEN 060: control de avisos sonoros bajo gesto del usuario */}
      <div
        className="dg-stack"
        data-testid="courier-sound-alerts-bar"
        style={{
          gap: "8px",
          marginBottom: "12px",
          padding: "12px",
          borderRadius: "12px",
          border: "1px solid var(--dg-border)",
          background: "var(--dg-surface-muted)",
        }}
      >
        {!soundAlertsEnabled ? (
          <>
            <p
              data-testid="courier-sound-inactive-notice"
              style={{ margin: 0, fontWeight: 600, overflowWrap: "anywhere" }}
            >
              {COURIER_SOUND_INACTIVE_NOTICE}
            </p>
            <div className="dg-btn-row">
              <button
                type="button"
                className="dg-btn"
                data-testid="courier-enable-sound-btn"
                style={{ minHeight: "44px", minWidth: "44px" }}
                onClick={handleEnableSoundAlerts}
              >
                <Bell size={18} aria-hidden="true" />
                <span>{COURIER_SOUND_ENABLE_BUTTON}</span>
              </button>
            </div>
          </>
        ) : (
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "10px",
              flexWrap: "wrap",
            }}
          >
            <span className="dg-pill" data-testid="courier-sound-active-badge">
              <Bell size={16} aria-hidden="true" /> Avisos sonoros activos
            </span>
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              data-testid="courier-mute-sound-btn"
              style={{ minHeight: "44px", minWidth: "44px" }}
              onClick={handleMuteSoundAlerts}
            >
              <BellOff size={18} aria-hidden="true" />
              <span>{COURIER_SOUND_MUTE_BUTTON}</span>
            </button>
          </div>
        )}
      </div>

      {/* ORDEN 060: aviso de pantalla encendida y estado de ubicación en vivo mientras AVAILABLE */}
      {availability === "AVAILABLE" ? (
        <div className="dg-stack" style={{ gap: "8px", marginBottom: "12px" }}>
          <div
            className="dg-alert dg-alert--info"
            data-testid="courier-keep-screen-open-notice"
            style={{ margin: 0, overflowWrap: "anywhere" }}
          >
            {COURIER_KEEP_SCREEN_OPEN_NOTICE}
          </div>
          {liveLocationState.unavailable ? (
            <div
              role="alert"
              className="dg-alert dg-alert--error"
              data-testid="courier-location-unavailable-notice"
              style={{ margin: 0, overflowWrap: "anywhere" }}
            >
              {COURIER_LOCATION_UNAVAILABLE_NOTICE}
            </div>
          ) : liveLocationState.active ? (
            <div
              role="status"
              aria-live="polite"
              className="dg-alert dg-alert--success"
              data-testid="courier-live-location-status"
              style={{ margin: 0, overflowWrap: "anywhere" }}
            >
              {liveLocationStatusText}
            </div>
          ) : null}
        </div>
      ) : null}

      {offersPollError ? (
        <div
          role="status"
          aria-live="polite"
          className="dg-alert dg-alert--error"
          data-testid="courier-offers-poll-error"
          style={{ marginBottom: "12px" }}
        >
          {COURIER_OFFERS_POLL_ERROR_MESSAGE}
        </div>
      ) : null}

      {availableOffers.length === 0 ? (
        <div
          className="dg-alert dg-alert--info"
          data-testid="courier-no-offers"
          style={{ margin: 0 }}
        >
          No hay ofertas por ahora.
        </div>
      ) : (
        <div className="dg-stack" style={{ gap: "12px" }}>
          {availableOffers.map((offer) => {
            const countdown = formatOfferCountdown(offer.expiresAt, clockTickMs);
            const isNew = newOfferIds.has(offer.offerId) && !countdown.expired;
            const actionsDisabled = !sessionUser || busyAction !== null || countdown.expired;
            return (
              <article
                key={offer.offerId}
                className={`dg-card${isNew ? " dg-offer-card--new" : ""}`}
                data-testid={`courier-offer-card-${offer.offerId}`}
                style={{
                  padding: "16px",
                  borderColor: isNew ? undefined : "rgba(121, 213, 208, 0.35)",
                  opacity: countdown.expired ? 0.65 : 1,
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "12px",
                    flexWrap: "wrap",
                  }}
                >
                  <div className="dg-stack" style={{ gap: "4px", minWidth: 0 }}>
                    <strong style={{ fontSize: "1.05rem", overflowWrap: "anywhere" }}>
                      {offer.restaurantName}
                      {offer.branchName ? ` · ${offer.branchName}` : ""}
                    </strong>
                    <span className="dg-muted" style={{ overflowWrap: "anywhere" }}>
                      Recogida: {offer.pickupAddress}
                    </span>
                    <span className="dg-muted" style={{ overflowWrap: "anywhere" }}>
                      Destino: {offer.dropoffAddress || "Por confirmar"}
                    </span>
                  </div>
                  <div className="dg-stack" style={{ gap: "6px", alignItems: "flex-start" }}>
                    <span className="dg-pill" style={{ fontWeight: 700 }}>
                      Valor del domicilio: ${offer.deliveryFeeCop.toLocaleString("es-CO")} COP
                    </span>
                    {countdown.label ? (
                      <span
                        className="dg-pill"
                        data-testid={`courier-offer-countdown-${offer.offerId}`}
                        style={{
                          fontWeight: 700,
                          color: countdown.expired ? "#991b1b" : undefined,
                        }}
                      >
                        {countdown.expired ? `${countdown.label} · Vencida` : countdown.label}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="dg-btn-row" style={{ marginTop: "12px" }}>
                  <button
                    type="button"
                    className="dg-btn"
                    data-testid={`courier-accept-offer-${offer.offerId}`}
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={actionsDisabled}
                    onClick={() => {
                      void handleAcceptOffer(offer.offerId);
                    }}
                  >
                    {busyAction === `accept-${offer.offerId}`
                      ? "Aceptando..."
                      : countdown.expired
                        ? "Oferta vencida"
                        : "Aceptar"}
                  </button>
                  <button
                    type="button"
                    className="dg-btn dg-btn--secondary"
                    data-testid={`courier-decline-offer-${offer.offerId}`}
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={actionsDisabled}
                    onClick={() => {
                      void handleDeclineOffer(offer.offerId);
                    }}
                  >
                    {busyAction === `decline-${offer.offerId}` ? "Rechazando..." : "Rechazar"}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}

// ORDEN 049 (L4-C): transparencia de asignación para el domiciliario. Solo describe los
// criterios que ya usa el código; los valores salen de la política operativa publicada.
function CourierAssignmentInfoSection() {
  const { sessionUser } = useCourierPortal();
  const [policy, setPolicy] = useState<AssignmentPolicy>({ published: false });
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    if (!sessionUser) {
      return;
    }
    let active = true;
    callProxy<unknown>("couriers/assignment-policy", "GET")
      .then((data) => {
        if (active) {
          setPolicy(readAssignmentPolicy(data));
        }
      })
      .catch(() => {
        if (active) {
          setPolicy({ published: false });
        }
      })
      .finally(() => {
        if (active) {
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, [sessionUser]);

  const sections = assignmentExplanation(policy);

  return (
    <section
      className="dg-card"
      aria-labelledby="courier-assignment-title"
      data-testid="courier-assignment-info"
    >
      <h2 id="courier-assignment-title" style={{ marginBottom: "6px" }}>
        Cómo se asignan las ofertas
      </h2>
      <p className="dg-muted" style={{ margin: "0 0 10px" }}>
        Estas son las reglas que usa hoy DOMIGOO para mostrarte ofertas. No hay otras.
      </p>
      {loaded && !policy.published ? (
        <div
          className="dg-alert dg-alert--info"
          data-testid="courier-assignment-no-policy"
          style={{ marginBottom: "10px" }}
        >
          Todavía no hay una política operativa publicada. Sin ella no se publican ofertas.
        </div>
      ) : null}
      <details className="dg-details" data-testid="courier-assignment-details">
        <summary data-testid="courier-assignment-toggle">Ver criterios de asignación</summary>
        <div className="dg-stack" style={{ gap: "12px" }}>
          {sections.map((section) => (
            <div key={section.title}>
              <h3 style={{ margin: "0 0 6px", fontSize: "0.98rem" }}>{section.title}</h3>
              <ul style={{ margin: 0, paddingLeft: "1.2rem", display: "grid", gap: "4px" }}>
                {section.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

function CourierActiveOrderCard({
  orderView,
  mode,
}: {
  orderView: CourierOrderView;
  mode: "summary" | "delivery";
}) {
  const showPickupActions = canCourierSeePickupActions(orderView.status);
  const showDropoffActions = canCourierSeeDropoffActions(orderView.status);

  const restaurantTelHref = showPickupActions ? buildTelHref(orderView.restaurantPhone) : null;
  const restaurantWaHref = showPickupActions
    ? buildCourierWhatsAppHref(orderView.restaurantPhone, orderView.referenceCode)
    : null;
  const pickupMapsHref = showPickupActions
    ? buildGoogleMapsDirectionsHref(orderView.pickupLatitude, orderView.pickupLongitude)
    : null;

  const customerTelHref = showDropoffActions ? buildTelHref(orderView.customerPhone) : null;
  const customerWaHref = showDropoffActions
    ? buildCourierWhatsAppHref(orderView.customerPhone, orderView.referenceCode)
    : null;
  const dropoffMapsHref = showDropoffActions
    ? buildGoogleMapsDirectionsHref(orderView.dropoffLatitude, orderView.dropoffLongitude)
    : null;

  const pickupHeading = formatPickupHeading(orderView.restaurantName, orderView.branchName);

  const actionLinkStyle = {
    minHeight: "44px",
    minWidth: "44px",
    maxWidth: "100%",
    whiteSpace: "normal" as const,
    textAlign: "center" as const,
  };

  return (
    <article
      className="dg-card dg-stack"
      data-testid={
        mode === "summary" ? "courier-home-active-order-card" : "courier-active-order-card"
      }
      style={{
        gap: "14px",
        borderColor: "rgba(121, 213, 208, 0.55)",
      }}
    >
      <div
        className="dg-alert dg-alert--success"
        data-testid="courier-active-order-header"
        style={{ margin: 0, overflowWrap: "anywhere" }}
      >
        {orderView.referenceCode ? (
          <>
            Pedido <strong>#{orderView.referenceCode}</strong> ·{" "}
          </>
        ) : (
          "Pedido activo · "
        )}
        Estado: <strong>{orderStatusLabel(orderView.status)}</strong>
        {typeof orderView.deliveryFeeCop === "number"
          ? ` · Domicilio: $${orderView.deliveryFeeCop.toLocaleString("es-CO")} COP`
          : ""}
      </div>

      {mode === "delivery" ? (
        <CourierRouteCard orderId={orderView.id} status={orderView.status} />
      ) : null}

      <div
        className="dg-stack"
        data-testid="courier-pickup-block"
        style={{
          gap: "8px",
          padding: "12px",
          borderRadius: "12px",
          border: "1px solid var(--dg-border)",
          background: "var(--dg-surface-muted)",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1rem" }}>Recoger en</h2>
        <p style={{ margin: 0, fontWeight: 700, overflowWrap: "anywhere" }}>{pickupHeading}</p>
        <p className="dg-muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          {orderView.pickupAddress?.trim() || "Dirección de recogida por confirmar."}
        </p>

        {showPickupActions ? (
          <>
            <div className="dg-btn-row" style={{ marginTop: "4px" }}>
              {restaurantTelHref ? (
                <a
                  href={restaurantTelHref}
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-call-restaurant"
                  style={actionLinkStyle}
                >
                  <Phone size={18} aria-hidden="true" />
                  <span>Llamar al restaurante</span>
                </a>
              ) : null}
              {restaurantWaHref ? (
                <a
                  href={restaurantWaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-whatsapp-restaurant"
                  style={actionLinkStyle}
                >
                  <MessageCircle size={18} aria-hidden="true" />
                  <span>WhatsApp al restaurante</span>
                </a>
              ) : null}
              {pickupMapsHref ? (
                <a
                  href={pickupMapsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-maps-pickup"
                  style={actionLinkStyle}
                >
                  <Navigation size={18} aria-hidden="true" />
                  <span>Cómo llegar a recoger</span>
                </a>
              ) : null}
            </div>
            {!restaurantTelHref ? (
              <p
                className="dg-muted"
                data-testid="courier-restaurant-phone-unavailable"
                style={{ margin: 0, fontSize: "0.875rem" }}
              >
                Teléfono del restaurante no disponible para llamadas ni WhatsApp en este pedido.
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      <div
        className="dg-stack"
        data-testid="courier-dropoff-block"
        style={{
          gap: "8px",
          padding: "12px",
          borderRadius: "12px",
          border: "1px solid var(--dg-border)",
          background: "var(--dg-surface-muted)",
        }}
      >
        <h2 style={{ margin: 0, fontSize: "1rem" }}>Entregar en</h2>
        {orderView.customerName?.trim() ? (
          <p style={{ margin: 0, fontWeight: 700, overflowWrap: "anywhere" }}>
            {orderView.customerName.trim()}
          </p>
        ) : null}
        <p className="dg-muted" style={{ margin: 0, overflowWrap: "anywhere" }}>
          {orderView.dropoffAddress?.trim() || "Dirección de entrega por confirmar."}
        </p>

        {showDropoffActions ? (
          <>
            <div className="dg-btn-row" style={{ marginTop: "4px" }}>
              {customerTelHref ? (
                <a
                  href={customerTelHref}
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-call-customer"
                  style={actionLinkStyle}
                >
                  <Phone size={18} aria-hidden="true" />
                  <span>Llamar al cliente</span>
                </a>
              ) : null}
              {customerWaHref ? (
                <a
                  href={customerWaHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-whatsapp-customer"
                  style={actionLinkStyle}
                >
                  <MessageCircle size={18} aria-hidden="true" />
                  <span>WhatsApp al cliente</span>
                </a>
              ) : null}
              {dropoffMapsHref ? (
                <a
                  href={dropoffMapsHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-maps-dropoff"
                  style={actionLinkStyle}
                >
                  <Navigation size={18} aria-hidden="true" />
                  <span>Cómo llegar a entregar</span>
                </a>
              ) : null}
            </div>
            {!customerTelHref ? (
              <p
                className="dg-muted"
                data-testid="courier-customer-phone-unavailable"
                style={{ margin: 0, fontSize: "0.875rem" }}
              >
                Teléfono del cliente no disponible para llamadas ni WhatsApp en este pedido.
              </p>
            ) : null}
          </>
        ) : null}
      </div>

      {mode === "summary" ? (
        <div className="dg-btn-row">
          <Link
            href="/domiciliario/entrega"
            className="dg-btn"
            data-testid="courier-open-delivery-screen"
            style={actionLinkStyle}
          >
            Ir a entrega en curso
          </Link>
        </div>
      ) : null}
    </article>
  );
}

function CourierCancelOrderSection({ order }: { order: CourierOrderView }) {
  const { busyAction, handleCancelActiveOrder } = useCourierPortal();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState("");
  const [reasonError, setReasonError] = useState("");

  if (!canCourierCancelOrder(order.status)) {
    return null;
  }

  const cancelling = busyAction === "cancel-order";
  const trimmedLength = reason.trim().length;

  async function handleSubmitCancel(e: FormEvent) {
    e.preventDefault();
    const check = validateCourierCancelReason(reason);
    if (!check.ok) {
      setReasonError(check.message);
      return;
    }
    setReasonError("");
    const ok = await handleCancelActiveOrder(check.reason);
    if (ok) {
      setOpen(false);
      setReason("");
    }
  }

  return (
    <section
      className="dg-card dg-stack"
      aria-labelledby="courier-cancel-order-title"
      data-testid="courier-cancel-section"
      style={{
        gap: "12px",
        borderColor: "rgba(185, 28, 28, 0.35)",
      }}
    >
      <div className="dg-stack" style={{ gap: "4px" }}>
        <h2 id="courier-cancel-order-title" style={{ margin: 0, fontSize: "1.05rem" }}>
          ¿Tuviste un inconveniente antes de recoger?
        </h2>
        <p className="dg-muted" style={{ margin: 0, fontSize: "0.92rem" }}>
          Solo puedes soltar el pedido antes de confirmar el PIN de recogida en el restaurante.
        </p>
      </div>

      {!open ? (
        <div className="dg-btn-row">
          <button
            type="button"
            className="dg-btn dg-btn--danger"
            data-testid="courier-cancel-toggle"
            disabled={busyAction !== null}
            style={{ minHeight: "44px", minWidth: "44px", maxWidth: "100%" }}
            onClick={() => {
              setReasonError("");
              setOpen(true);
            }}
          >
            <XCircle size={18} aria-hidden="true" />
            <span>No puedo hacer este pedido</span>
          </button>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            void handleSubmitCancel(e);
          }}
          className="dg-stack"
          data-testid="courier-cancel-form"
          style={{ gap: "10px" }}
        >
          <p style={{ margin: 0, fontSize: "0.92rem" }}>
            Confirma por qué debes soltar este pedido. El restaurante recibirá el aviso de
            inmediato.
          </p>
          <label className="dg-field" htmlFor="courier-cancel-reason">
            <span>Motivo (obligatorio, máximo {COURIER_CANCEL_MAX_REASON_LENGTH} caracteres)</span>
            <textarea
              id="courier-cancel-reason"
              className="dg-input"
              rows={3}
              maxLength={COURIER_CANCEL_MAX_REASON_LENGTH}
              value={reason}
              onChange={(e) => {
                setReason(e.target.value);
                if (reasonError) {
                  setReasonError("");
                }
              }}
              placeholder="Ej.: Se pinchó la moto camino al restaurante"
              disabled={cancelling}
              style={{ resize: "vertical", minHeight: "84px", width: "100%" }}
            />
          </label>
          <div
            style={{
              display: "flex",
              justifyContent: "space-between",
              alignItems: "center",
              gap: "8px",
              flexWrap: "wrap",
            }}
          >
            <span className="dg-muted" style={{ fontSize: "0.85rem" }}>
              {trimmedLength}/{COURIER_CANCEL_MAX_REASON_LENGTH} caracteres
            </span>
          </div>
          {reasonError ? (
            <div role="alert" className="dg-alert dg-alert--error" style={{ margin: 0 }}>
              {reasonError}
            </div>
          ) : null}
          <div className="dg-btn-row">
            <button
              type="submit"
              className="dg-btn dg-btn--danger"
              data-testid="courier-cancel-confirm"
              disabled={busyAction !== null}
              style={{ minHeight: "44px", minWidth: "44px", maxWidth: "100%" }}
            >
              {cancelling ? "Soltando pedido..." : "Confirmar y soltar pedido"}
            </button>
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              data-testid="courier-cancel-abort"
              disabled={cancelling}
              style={{ minHeight: "44px", minWidth: "44px", maxWidth: "100%" }}
              onClick={() => {
                setOpen(false);
                setReasonError("");
              }}
            >
              Seguir con el pedido
            </button>
          </div>
        </form>
      )}
    </section>
  );
}

export function CourierHomeScreen() {
  const { availability, courierId, courierStatus, firstName, lastName, orderView } =
    useCourierPortal();
  const courierFullName = `${firstName.trim()} ${lastName.trim()}`.trim();
  const isNotApproved = !courierId || (courierStatus !== "" && courierStatus !== "APPROVED");

  return (
    <div className="dg-stack" data-testid="domiciliario-home-screen">
      <div className="dg-card">
        <span className="dg-badge" style={{ marginBottom: "8px" }}>
          Inicio · Domiciliario
        </span>
        <h1 style={{ margin: "4px 0 8px", fontSize: "clamp(1.35rem, 3vw, 1.75rem)" }}>
          Tu jornada en Tocancipá
        </h1>
        <p className="dg-muted" style={{ margin: 0 }}>
          Revisa tu estado operativo, configura tu perfil documental, comparte ubicación y avanza en
          tu entrega actual.
        </p>
        <div className="dg-btn-row" style={{ marginTop: "14px" }}>
          <span className="dg-pill">
            Disponibilidad: {availability === "AVAILABLE" ? "Disponible" : "Desconectado"}
          </span>
          <span className="dg-pill" data-testid="courier-profile-pill">
            Perfil:{" "}
            {courierId
              ? `${courierFullName || "Registrado"}${courierStatus ? ` · ${courierStatusLabel(courierStatus)}` : ""}`
              : "Pendiente por crear"}
          </span>
          <span className="dg-pill" data-testid="courier-general-status">
            Estado: {courierStatus ? courierStatusLabel(courierStatus) : "En registro"}
          </span>
          {orderView ? (
            <span className="dg-pill">Entrega activa ({orderStatusLabel(orderView.status)})</span>
          ) : null}
        </div>
        {isNotApproved ? (
          <div
            className="dg-alert dg-alert--info dg-stack"
            data-testid="courier-not-approved-notice"
            style={{ marginTop: "12px", marginBottom: 0, gap: "8px" }}
          >
            <p style={{ margin: 0, fontWeight: 600 }}>{NOT_APPROVED_FOR_OFFERS_MESSAGE}</p>
            <div className="dg-btn-row">
              <Link
                href="/domiciliario/perfil"
                className="dg-btn dg-btn--secondary"
                data-testid="courier-complete-onboarding-link"
                style={{ minHeight: "44px", minWidth: "44px" }}
              >
                Completar vehículo y documentos
              </Link>
            </div>
          </div>
        ) : null}
      </div>

      {orderView ? <CourierActiveOrderCard orderView={orderView} mode="summary" /> : null}

      <CourierAvailableOffersSection />

      <CourierAssignmentInfoSection />

      <div className="dg-grid-2">
        <Link href="/domiciliario/perfil" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Mi perfil y documentos</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Registra tus datos básicos, vehículo y documentos para validación administrativa.
          </p>
        </Link>

        <Link href="/domiciliario/ubicacion" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Disponibilidad y ubicación</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Activa tu disponibilidad y reporta tu ubicación GPS en Tocancipá.
          </p>
        </Link>

        <Link href="/domiciliario/entrega" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Entrega en curso</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Avanza paso a paso: en camino, en restaurante, PIN recogida, en cliente y PIN entrega.
          </p>
        </Link>

        <Link href="/domiciliario/cuenta" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Mi cuenta</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Consulta tu sesión, términos para domiciliarios y privacidad.
          </p>
        </Link>
      </div>
    </div>
  );
}

export function CourierPerfilScreen() {
  const {
    sessionUser,
    busyAction,
    firstName,
    setFirstName,
    lastName,
    setLastName,
    documentType,
    setDocumentType,
    documentNumber,
    setDocumentNumber,
    courierId,
    courierStatus,
    handleCreateProfile,
    loadMyProfile,
    setStatusMessage,
  } = useCourierPortal();

  return (
    <div className="dg-stack" data-testid="domiciliario-perfil-screen">
      <section className="dg-card" aria-labelledby="courier-profile-title">
        <h1 id="courier-profile-title" style={{ marginBottom: "8px" }}>
          Mi perfil y documentos
        </h1>
        <p className="dg-muted">
          Completa tus datos de identificación, registra tu vehículo y sube tus documentos para
          enviar tu solicitud a verificación.
        </p>
        <form
          onSubmit={(e) => {
            void handleCreateProfile(e);
          }}
          className="dg-stack"
        >
          <div className="dg-grid-2">
            <label className="dg-field" htmlFor="courier-first-name">
              <span>Nombres</span>
              <input
                id="courier-first-name"
                className="dg-input"
                type="text"
                value={firstName}
                onChange={(e) => {
                  setFirstName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="courier-last-name">
              <span>Apellidos</span>
              <input
                id="courier-last-name"
                className="dg-input"
                type="text"
                value={lastName}
                onChange={(e) => {
                  setLastName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="courier-doc-type">
              <span>Tipo de documento</span>
              <select
                id="courier-doc-type"
                className="dg-select"
                value={documentType}
                onChange={(e) => {
                  setDocumentType(e.target.value);
                }}
              >
                <option value="CC">Cédula de ciudadanía (CC)</option>
                <option value="CE">Cédula de extranjería (CE)</option>
                <option value="PPT">PPT</option>
              </select>
            </label>
            <label className="dg-field" htmlFor="courier-doc-number">
              <span>Número de documento</span>
              <input
                id="courier-doc-number"
                className="dg-input"
                type="text"
                value={documentNumber}
                onChange={(e) => {
                  setDocumentNumber(e.target.value);
                }}
                required
              />
            </label>
          </div>
          <div className="dg-btn-row">
            <button
              type="submit"
              className="dg-btn"
              style={{ minHeight: "44px", minWidth: "44px" }}
              disabled={!sessionUser || busyAction === "profile"}
            >
              {busyAction === "profile" ? "Guardando..." : "Guardar perfil"}
            </button>
            {courierId ? (
              <span className="dg-pill" data-testid="courier-profile-status">
                Perfil registrado
                {courierStatus ? ` · ${courierStatusLabel(courierStatus)}` : ""}
              </span>
            ) : null}
          </div>
        </form>
      </section>

      <CourierOnboardingSteps
        sessionActive={Boolean(sessionUser)}
        courierId={courierId}
        courierStatus={courierStatus}
        onProfileRefresh={loadMyProfile}
        onStatusMessage={setStatusMessage}
      />
    </div>
  );
}

export function CourierUbicacionScreen() {
  const {
    sessionUser,
    busyAction,
    courierStatus,
    availability,
    liveLocationState,
    clockTickMs,
    longitude,
    latitude,
    geoStatus,
    handleUseMyLocation,
    handleAvailability,
    handleSendLocation,
  } = useCourierPortal();

  const isNotApproved = courierStatus !== "" && courierStatus !== "APPROVED";

  const liveLocationStatusText = formatCourierLiveLocationStatus(
    liveLocationState.lastSentAtMs,
    clockTickMs,
  );

  return (
    <div className="dg-stack" data-testid="domiciliario-ubicacion-screen">
      <section className="dg-card" aria-labelledby="courier-availability-title">
        <h1 id="courier-availability-title" style={{ marginBottom: "8px" }}>
          Disponibilidad y ubicación
        </h1>
        {isNotApproved ? (
          <div
            className="dg-alert dg-alert--info"
            data-testid="courier-ubicacion-not-approved-notice"
            style={{ marginBottom: "12px", overflowWrap: "anywhere" }}
          >
            {NOT_APPROVED_FOR_OFFERS_MESSAGE}
          </div>
        ) : null}
        <div className="dg-btn-row" style={{ marginBottom: "14px" }}>
          <button
            type="button"
            className="dg-btn"
            data-testid="courier-go-available-btn"
            style={{ minHeight: "44px", minWidth: "44px" }}
            disabled={!sessionUser || busyAction === "availability" || isNotApproved}
            onClick={() => {
              void handleAvailability("AVAILABLE");
            }}
          >
            Conectarme (Disponible)
          </button>
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            data-testid="courier-go-offline-btn"
            style={{ minHeight: "44px", minWidth: "44px" }}
            disabled={!sessionUser || busyAction === "availability"}
            onClick={() => {
              void handleAvailability("OFFLINE");
            }}
          >
            Desconectarme
          </button>
          <span className="dg-pill" data-testid="courier-availability-pill">
            Estado actual: {availability === "AVAILABLE" ? "Disponible" : "Desconectado"}
          </span>
        </div>

        {availability === "AVAILABLE" ? (
          <div className="dg-stack" style={{ gap: "8px", marginBottom: "14px" }}>
            <div
              className="dg-alert dg-alert--info"
              data-testid="courier-ubicacion-keep-screen-notice"
              style={{ margin: 0, overflowWrap: "anywhere" }}
            >
              {COURIER_KEEP_SCREEN_OPEN_NOTICE}
            </div>
            {liveLocationState.unavailable ? (
              <div
                role="alert"
                className="dg-alert dg-alert--error"
                data-testid="courier-ubicacion-unavailable-notice"
                style={{ margin: 0, overflowWrap: "anywhere" }}
              >
                {COURIER_LOCATION_UNAVAILABLE_NOTICE}
              </div>
            ) : liveLocationState.active ? (
              <div
                role="status"
                aria-live="polite"
                className="dg-alert dg-alert--success"
                data-testid="courier-ubicacion-live-status"
                style={{ margin: 0, overflowWrap: "anywhere" }}
              >
                {liveLocationStatusText}
              </div>
            ) : null}
          </div>
        ) : null}

        <form
          onSubmit={(e) => {
            void handleSendLocation(e);
          }}
          className="dg-stack"
        >
          <p className="dg-muted" style={{ margin: 0 }}>
            {geoStatus}
          </p>
          <div className="dg-btn-row">
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              style={{ minHeight: "44px", minWidth: "44px" }}
              disabled={busyAction === "geo"}
              onClick={handleUseMyLocation}
            >
              {busyAction === "geo" ? "Obteniendo ubicación..." : "Usar mi ubicación"}
            </button>
            <button
              type="submit"
              className="dg-btn"
              style={{ minHeight: "44px", minWidth: "44px" }}
              disabled={!sessionUser || busyAction === "location"}
            >
              {busyAction === "location" ? "Enviando..." : "Reportar ubicación"}
            </button>
          </div>

          <details className="dg-details">
            <summary>Opciones avanzadas (coordenadas)</summary>
            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="courier-lng">
                <span>Longitud (solo lectura)</span>
                <input
                  id="courier-lng"
                  className="dg-input"
                  type="text"
                  value={longitude}
                  readOnly
                />
              </label>
              <label className="dg-field" htmlFor="courier-lat">
                <span>Latitud (solo lectura)</span>
                <input
                  id="courier-lat"
                  className="dg-input"
                  type="text"
                  value={latitude}
                  readOnly
                />
              </label>
            </div>
          </details>
        </form>
      </section>
    </div>
  );
}

export function CourierEntregaScreen() {
  const {
    sessionUser,
    busyAction,
    pickupPin,
    setPickupPin,
    deliveryPin,
    setDeliveryPin,
    orderView,
    loadMyActiveOrder,
    handleJourneyStep,
    handleVerifyPin,
  } = useCourierPortal();

  const status = orderView?.status ?? "";
  const stepIndex =
    status === "DELIVERED"
      ? 5
      : status === "AT_DROPOFF"
        ? 4
        : status === "PICKED_UP"
          ? 3
          : status === "AT_PICKUP"
            ? 2
            : 1;

  return (
    <div className="dg-stack" data-testid="domiciliario-entrega-screen">
      {!orderView ? <CourierAvailableOffersSection /> : null}

      <section className="dg-card" aria-labelledby="courier-delivery-title">
        <h1 id="courier-delivery-title" style={{ marginBottom: "8px" }}>
          Entrega en curso
        </h1>

        <div className="dg-stepper" aria-label="Pasos de entrega">
          <div className={`dg-step-pill ${stepIndex > 1 ? "dg-step-pill--done" : ""}`}>
            1. En camino
          </div>
          <div className={`dg-step-pill ${stepIndex > 2 ? "dg-step-pill--done" : ""}`}>
            2. En restaurante
          </div>
          <div className={`dg-step-pill ${stepIndex > 3 ? "dg-step-pill--done" : ""}`}>
            3. PIN recogida
          </div>
          <div className={`dg-step-pill ${stepIndex > 4 ? "dg-step-pill--done" : ""}`}>
            4. En cliente
          </div>
          <div className={`dg-step-pill ${stepIndex === 5 ? "dg-step-pill--done" : ""}`}>
            5. PIN entrega
          </div>
        </div>

        <div className="dg-stack">
          {orderView ? (
            <CourierActiveOrderCard orderView={orderView} mode="delivery" />
          ) : (
            <p className="dg-muted" style={{ margin: 0 }}>
              Acepta una oferta disponible arriba para iniciar tu entrega paso a paso.
            </p>
          )}

          <div className="dg-btn-row">
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              disabled={!sessionUser || busyAction !== null}
              onClick={() => {
                void handleJourneyStep("arrive-pickup");
              }}
            >
              Voy en camino
            </button>
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              disabled={!sessionUser || busyAction !== null}
              onClick={() => {
                void handleJourneyStep("at-pickup");
              }}
            >
              Llegué al restaurante
            </button>
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              disabled={!sessionUser || busyAction !== null}
              onClick={() => {
                void handleJourneyStep("at-dropoff");
              }}
            >
              Llegué al cliente
            </button>
          </div>

          <div className="dg-grid-2">
            <div className="dg-btn-row" style={{ alignItems: "end" }}>
              <label className="dg-field" htmlFor="courier-pickup-pin" style={{ flex: 1 }}>
                <span>PIN de recogida</span>
                <input
                  id="courier-pickup-pin"
                  className="dg-input"
                  type="text"
                  value={pickupPin}
                  onChange={(e) => {
                    setPickupPin(e.target.value);
                  }}
                  placeholder="4-6 dígitos"
                />
              </label>
              <button
                type="button"
                className="dg-btn"
                disabled={!sessionUser || busyAction !== null}
                onClick={() => {
                  void handleVerifyPin("pickup-pin", pickupPin);
                }}
              >
                Confirmar recogida
              </button>
            </div>

            <div className="dg-btn-row" style={{ alignItems: "end" }}>
              <label className="dg-field" htmlFor="courier-delivery-pin" style={{ flex: 1 }}>
                <span>PIN de entrega</span>
                <input
                  id="courier-delivery-pin"
                  className="dg-input"
                  type="text"
                  value={deliveryPin}
                  onChange={(e) => {
                    setDeliveryPin(e.target.value);
                  }}
                  placeholder="4-6 dígitos"
                />
              </label>
              <button
                type="button"
                className="dg-btn"
                disabled={!sessionUser || busyAction !== null}
                onClick={() => {
                  void handleVerifyPin("delivery-pin", deliveryPin);
                }}
              >
                Confirmar entrega
              </button>
            </div>
          </div>

          <div className="dg-btn-row">
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              disabled={!sessionUser || busyAction !== null}
              onClick={() => {
                void loadMyActiveOrder();
              }}
            >
              Actualizar pedido activo
            </button>
          </div>
        </div>
      </section>

      {orderView ? <CourierCancelOrderSection order={orderView} /> : null}
    </div>
  );
}

export function CourierCuentaScreen() {
  const { sessionUser, handleLogout, loggingOut } = useCourierPortal();

  return (
    <div className="dg-stack" data-testid="domiciliario-cuenta-screen">
      <section className="dg-card" aria-labelledby="courier-account-title">
        <h1 id="courier-account-title" style={{ marginBottom: "6px" }}>
          Mi cuenta de domiciliario
        </h1>
        <p className="dg-muted">
          Sesión activa: <strong>{sessionUser?.email ?? sessionUser?.phoneE164}</strong> (Estado:{" "}
          {sessionUser?.status ?? "ACTIVE"}).
        </p>

        <div className="dg-btn-row" style={{ marginTop: "12px" }}>
          <Link href="/legal/domiciliarios" className="dg-btn dg-btn--secondary">
            Términos Domiciliarios
          </Link>
          <Link href="/privacidad" className="dg-btn dg-btn--secondary">
            Política de Privacidad
          </Link>
          <Link href="/legal/autorizacion" className="dg-btn dg-btn--secondary">
            Autorización de Datos
          </Link>
        </div>

        <div className="dg-btn-row" style={{ marginTop: "16px" }}>
          <button
            type="button"
            className="dg-btn dg-btn--danger"
            onClick={() => void handleLogout()}
            disabled={loggingOut}
          >
            {loggingOut ? "Cerrando sesión..." : "Cerrar sesión"}
          </button>
        </div>
      </section>

      <section
        className="dg-card dg-stack"
        aria-labelledby="courier-change-password-title"
        data-testid="voluntary-change-password-section"
      >
        <div>
          <h2 id="courier-change-password-title" style={{ margin: "0 0 6px" }}>
            Cambiar contraseña
          </h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Actualiza tu contraseña cuando lo necesites. Al guardar, se cerrarán tus demás sesiones
            activas.
          </p>
        </div>
        <ChangePasswordForm mode="voluntary" />
      </section>
    </div>
  );
}
