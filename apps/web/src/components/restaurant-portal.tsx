"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { ClipboardList, Home, PlusCircle, ShieldCheck, Store } from "lucide-react";
import { callProxy, PASSWORD_CHANGE_REQUIRED_EVENT, ProxyError } from "@/lib/api-client";
import type { CreateRestaurantPayload, QuotePayload } from "@/lib/contracts";
import { DomigooMap } from "./domigoo-map";
import { RestaurantOrderEta } from "./order-route";
import { nudgeDeliveryPoint, readDeliveryCoordinates } from "@/lib/maps/delivery-point";
import { isInsideBounds, TOCANCIPA_CENTER, type MapPoint } from "@/lib/maps/tocancipa";
import {
  findCurrentDocumentByKind,
  GEO_CONSENT_UNAVAILABLE_MESSAGE,
  resolveGeolocationConsentError,
  resolveRevokeGeolocationError,
  type CurrentLegalDocument,
} from "@/lib/legal-consents";
import {
  DELIVERY_FEE_MONEY_NOTE,
  deliveryFeeHint,
  formatCop,
  validateAgreedDeliveryFee,
} from "@/lib/delivery-fee";
import { orderStatusLabel } from "@/lib/order-status";
import {
  branchHoursSignature,
  branchStatusLabel,
  buildBranchHoursSlots,
  formatBogotaDateTime,
  getRestaurantInactiveMessage,
  getRestaurantReturnedNotice,
  hydrateBranchHoursForm,
  isRestaurantOrBranchInactive,
  parseBranchHoursSignature,
  resolveRestaurantOrderActionError,
  RESTAURANT_INACTIVE_MESSAGE,
  restaurantStatusLabel,
  WEEKDAY_OPTIONS,
  type BranchHourSlot,
} from "@/lib/portal-helpers";
import {
  clearBranchPublicPhone,
  createPublicPhoneEditorState,
  normalizeAndValidateClientPublicPhone,
  PUBLIC_PHONE_CONSENT_REQUIRED_MESSAGE,
  PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE,
  publicPhoneEditorReducer,
  resolvePublicPhoneSaveError,
  saveBranchPublicPhone,
} from "@/lib/public-directory";
import { BranchPublicPhoneView } from "@/lib/public-directory-views";
import {
  buildOrderStatusMap,
  createRestaurantOrderPoller,
  detectOrderStatusChanges,
  formatTrackingExpiration,
  formatUpdatedAgoLabel,
  hasNonTerminalRestaurantOrder,
  RESTAURANT_POLL_ERROR_MESSAGE,
  TRACKING_REVOKE_CONFIRM_MESSAGE,
  TRACKING_REVOKE_SUCCESS_MESSAGE,
  type RestaurantOrderPoller,
} from "@/lib/restaurant-orders-polling";
import {
  buildOrderWaveMap,
  buildRepublishPrefill,
  buildWaveSearchDisplay,
  COURIER_UNAVAILABLE_CANCEL_NOTICE,
  detectOrderWaveChanges,
  EXPIRED_ORDER_NOTICE,
  hasActiveWaveCountdown,
  isCourierUnavailableCancellation,
  PUBLISH_OPEN_HELP_TEXT,
  readOrderSearchStatus,
  REPUBLISH_PREFILL_NOTICE,
  type OrderSearchStatus,
} from "@/lib/restaurant-wave-search";
import {
  CUSTOMER_DATA_DECLARATION_LABEL,
  CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE,
  withCustomerDataDeclaration,
  readPresentedLegalNotice,
  type PresentedLegalNotice,
} from "@/lib/customer-data-declaration";
import {
  clearStoredActiveRole,
  getStoredActiveRole,
  ROLE_BASE_PATH,
  setStoredActiveRole,
} from "@/lib/role-session";
import {
  buildAbsoluteTrackingUrl,
  buildTrackingWhatsAppUrl,
  resolveTrackingShareBusinessName,
} from "@/lib/tracking-share";
import { ChangePasswordForm, ForceChangePasswordScreen } from "./change-password-form";
import { RoleAuthCard, type SessionUser } from "./role-auth-card";
import { RolePanelShell, type RoleNavItem } from "./role-panel-shell";
import { courierVehicleTypeLabel } from "@/lib/courier-onboarding";
import { readDraftHandoff, withoutDraftHandoff } from "@/lib/draft-handoff";
import { RestaurantCourierPicker, type RestaurantCourier } from "./restaurant-courier-picker";

type OrderView = {
  id: string;
  referenceCode?: string;
  status: string;
  customerName?: string | null;
  customerPhone?: string | null;
  dropoffAddress?: string | null;
  paymentMethod?: string | null;
  foodAmountCop?: number;
  deliveryFeeCop?: number;
  /** ORDEN 040: constancia del valor acordado (fecha) y tarifa mínima congelada al publicar. */
  deliveryFeeSetAt?: string | null;
  minimumDeliveryFeeCop?: number | null;
  pickupPin?: string;
  courier?: RestaurantCourier | null;
  /** ORDEN 076: código seguro de cancelación ("COURIER_UNAVAILABLE" o null; sin datos internos). */
  cancelReasonCode?: "COURIER_UNAVAILABLE" | null;
  /** ORDEN 058/059: progreso de búsqueda por oleadas cuando status === "SEEKING_COURIER". */
  search?: OrderSearchStatus;
};

type OrderEvent = {
  id: string;
  fromStatus: string | null;
  toStatus: string;
  createdAt: string;
};

export type RestaurantBranchItem = {
  id: string;
  restaurantId: string;
  restaurantName: string;
  establishmentName: string;
  name: string;
  addressLine: string;
  publicPhone?: string | null;
  /** ORDEN 042: el número guardado tiene autorización de publicación vigente. */
  publicPhoneAuthorized?: boolean;
  membershipRole?: "OWNER" | "MANAGER" | "OPERATOR";
  status: string;
  restaurantStatus?: string;
  /** ORDEN 054: motivo visible solo cuando DOMIGOO devolvió el registro a borrador. */
  reviewNote?: string | null;
  hours?: BranchHourSlot[];
};

export type RestaurantOrderSummary = {
  id: string;
  referenceCode: string;
  status: string;
  branchName: string;
  foodAmountCop: number;
  deliveryFeeCop: number;
  paymentMethod: string | null;
  customerName: string | null;
  dropoffAddress: string | null;
  pickupPin?: string;
  courier?: RestaurantCourier | null;
  /** ORDEN 076: código seguro de cancelación ("COURIER_UNAVAILABLE" o null; sin datos internos). */
  cancelReasonCode?: "COURIER_UNAVAILABLE" | null;
  /** ORDEN 058/059: progreso de búsqueda por oleadas cuando status === "SEEKING_COURIER". */
  search?: OrderSearchStatus;
  createdAt: string;
};

type RestaurantContextValue = {
  appName: string;
  sessionUser: SessionUser | null;
  statusMessage: string;
  errorMessage: string;
  busyAction: string | null;
  loggingOut: boolean;
  handleLogout: () => Promise<void>;
  // Geo
  showGeoConsent: boolean;
  setShowGeoConsent: (v: boolean) => void;
  geoConsentChecked: boolean;
  setGeoConsentChecked: (v: boolean) => void;
  geoConsentId: string | null;
  geoConsentDoc: CurrentLegalDocument | null;
  loadingGeoDoc: boolean;
  loadGeoConsentDocument: () => Promise<CurrentLegalDocument | null>;
  branchGeoStatus: string;
  dropoffGeoStatus: string;
  requestBrowserLocation: (target: "branch" | "dropoff") => void;
  handleAllowGeoConsent: () => Promise<void>;
  handleRevokeGeoConsent: () => Promise<void>;
  // Branch
  legalName: string;
  setLegalName: (v: string) => void;
  tradeName: string;
  setTradeName: (v: string) => void;
  nit: string;
  setNit: (v: string) => void;
  siteEmail: string;
  setSiteEmail: (v: string) => void;
  sitePhoneE164: string;
  setSitePhoneE164: (v: string) => void;
  establishmentName: string;
  setEstablishmentName: (v: string) => void;
  branchName: string;
  setBranchName: (v: string) => void;
  addressLine: string;
  setAddressLine: (v: string) => void;
  branchLongitude: string;
  branchLatitude: string;
  restaurantId: string;
  branchId: string;
  setBranchId: (v: string) => void;
  branches: RestaurantBranchItem[];
  selectedBranch: RestaurantBranchItem | undefined;
  loadingBranches: boolean;
  restaurantNotActive: boolean;
  restaurantInactiveMessage: string | null;
  hoursWeekdays: number[];
  toggleHoursWeekday: (weekday: number) => void;
  opensTime: string;
  setOpensTime: (v: string) => void;
  closesTime: string;
  setClosesTime: (v: string) => void;
  hoursMixedNotice: string | null;
  loadMyBranches: () => Promise<void>;
  handleCreateBranch: (e: FormEvent) => Promise<void>;
  handleSaveBranchHours: (e: FormEvent) => Promise<void>;
  handleActivateBranch: () => Promise<void>;
  handleSubmitRestaurant: () => Promise<void>;
  // Order wizard
  foodAmountCop: string;
  setFoodAmountCop: (v: string) => void;
  deliveryFeeCop: string;
  setDeliveryFeeCop: (v: string) => void;
  paymentMethod: "CASH" | "TRANSFER";
  setPaymentMethod: (v: "CASH" | "TRANSFER") => void;
  quoteSummary: string;
  minimumFeeCop: number | null;
  orderId: string;
  setOrderId: (v: string) => void;
  activeOrderReferenceCode: string | null;
  handleQuote: () => Promise<void>;
  handleCreateDraft: (e: FormEvent) => Promise<void>;
  // Publish
  customerName: string;
  setCustomerName: (v: string) => void;
  customerPhone: string;
  setCustomerPhone: (v: string) => void;
  dropoffAddress: string;
  setDropoffAddress: (v: string) => void;
  dropoffPoint: MapPoint | null;
  confirmedDropoff: MapPoint | null;
  branchOrigin: MapPoint | null;
  quoteDistance: number | null;
  updateDropoffPoint: (point: MapPoint | null) => void;
  confirmDropoffPoint: () => Promise<void>;
  publishMode: "OPEN" | "DIRECT";
  setPublishMode: (v: "OPEN" | "DIRECT") => void;
  customerDataDeclared: boolean;
  contactNotice: PresentedLegalNotice | null;
  contactNoticeLoading: boolean;
  reloadContactDocuments: () => Promise<void>;
  restaurantTermsDocument: PresentedLegalNotice | null;
  restaurantTermsAccepted: boolean;
  setRestaurantTermsAccepted: (v: boolean) => void;
  setCustomerDataDeclared: (v: boolean) => void;
  courierId: string;
  setCourierId: (v: string) => void;
  handlePublish: (e: FormEvent) => Promise<void>;
  // Tracking
  myOrders: RestaurantOrderSummary[];
  loadingOrders: boolean;
  loadMyOrders: () => Promise<void>;
  lastOrdersUpdatedAt: number | null;
  pollingHasError: boolean;
  changedOrderIds: ReadonlySet<string>;
  orderStatusAnnouncement: string;
  orderView: OrderView | null;
  events: OrderEvent[];
  trackingOrderId: string;
  trackingUrl: string;
  trackingExpiresAt: string | null;
  trackingWhatsAppUrl: string;
  handleRefreshOrder: (targetOrderId?: string) => Promise<void>;
  handleCreateTrackingLink: (targetOrderId?: string) => Promise<void>;
  handleRevokeTrackingLink: (targetOrderId?: string) => Promise<boolean>;
  confirmCancelOrderId: string | null;
  setConfirmCancelOrderId: (v: string | null) => void;
  cancelReason: string;
  setCancelReason: (v: string) => void;
  cancelError: string;
  setCancelError: (v: string) => void;
  handleCancelOrder: (targetOrderId: string) => Promise<void>;
  republishNotice: string;
  handleRepublishOrder: (targetOrder: RestaurantOrderSummary) => Promise<void>;
};

export const RESTAURANT_CANCELLABLE_STATUSES = new Set([
  "DRAFT",
  "SEEKING_COURIER",
  "ACCEPTED",
  "ARRIVING_PICKUP",
  "AT_PICKUP",
]);

const RestaurantContext = createContext<RestaurantContextValue | null>(null);

const RESTAURANT_NAV_ITEMS: RoleNavItem[] = [
  {
    href: "/restaurante",
    label: "Inicio",
    shortLabel: "Inicio",
    icon: <Home size={18} />,
    testId: "nav-restaurante-inicio",
  },
  {
    href: "/restaurante/negocio",
    label: "Mi negocio y sucursal",
    shortLabel: "Negocio",
    icon: <Store size={18} />,
    testId: "nav-restaurante-negocio",
  },
  {
    href: "/restaurante/nuevo-domicilio",
    label: "Nuevo domicilio",
    shortLabel: "Nuevo",
    icon: <PlusCircle size={18} />,
    testId: "nav-restaurante-nuevo",
  },
  {
    href: "/restaurante/pedidos",
    label: "Pedidos activos",
    shortLabel: "Pedidos",
    icon: <ClipboardList size={18} />,
    testId: "nav-restaurante-pedidos",
  },
  {
    href: "/restaurante/cuenta",
    label: "Mi cuenta",
    shortLabel: "Cuenta",
    icon: <ShieldCheck size={18} />,
    testId: "nav-restaurante-cuenta",
  },
];

export function RestaurantPortalShell({
  appName,
  children,
}: {
  appName: string;
  children: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [statusMessage, setStatusMessage] = useState<string>("");
  const [errorMessage, setErrorMessage] = useState<string>("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [sessionUser, setSessionUser] = useState<SessionUser | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  // Geolocalización
  const [showGeoConsent, setShowGeoConsent] = useState(false);
  const [geoConsentChecked, setGeoConsentChecked] = useState(false);
  const [geoConsentId, setGeoConsentId] = useState<string | null>(null);
  const [geoConsentDoc, setGeoConsentDoc] = useState<CurrentLegalDocument | null>(null);
  const [loadingGeoDoc, setLoadingGeoDoc] = useState(false);
  const [branchGeoStatus, setBranchGeoStatus] = useState(
    "Coordenadas por defecto: Tocancipá centro.",
  );
  const [dropoffGeoStatus, setDropoffGeoStatus] = useState(
    "Coordenadas por defecto: Tocancipá centro.",
  );

  // Sucursal
  const [legalName, setLegalName] = useState("");
  const [tradeName, setTradeName] = useState("");
  const [nit, setNit] = useState("");
  const [siteEmail, setSiteEmail] = useState("");
  const [sitePhoneE164, setSitePhoneE164] = useState("");
  const [establishmentName, setEstablishmentName] = useState("");
  const [branchName, setBranchName] = useState("");
  const [addressLine, setAddressLine] = useState("");
  const [branchLongitude, setBranchLongitude] = useState("-73.9125");
  const [branchLatitude, setBranchLatitude] = useState("4.9652");
  const [restaurantId, setRestaurantId] = useState("");
  const [branchId, setBranchIdValue] = useState("");
  const [courierId, setCourierId] = useState("");
  const setBranchId = useCallback((value: string) => {
    setBranchIdValue(value);
    if (value !== branchIdRef.current) setCourierId("");
  }, []);
  const branchIdRef = useRef(branchId);
  const [branches, setBranches] = useState<RestaurantBranchItem[]>([]);
  const [loadingBranches, setLoadingBranches] = useState(false);
  const [hoursWeekdays, setHoursWeekdays] = useState<number[]>([1, 2, 3, 4, 5, 6, 7]);
  const [opensTime, setOpensTime] = useState("08:00");
  const [closesTime, setClosesTime] = useState("21:00");
  const [hoursMixedNotice, setHoursMixedNotice] = useState<string | null>(null);

  useEffect(() => {
    branchIdRef.current = branchId;
  }, [branchId]);

  // Borrador y cotización
  const [foodAmountCop, setFoodAmountCop] = useState("25000");
  const [deliveryFeeCop, setDeliveryFeeCop] = useState("6000");
  const [paymentMethod, setPaymentMethod] = useState<"CASH" | "TRANSFER">("CASH");
  const [quoteSummary, setQuoteSummary] = useState<string>("");
  // ORDEN 040: tarifa mínima publicada de la última cotización. Se descarta si cambian los puntos.
  const [minimumFeeCop, setMinimumFeeCop] = useState<number | null>(null);
  const [orderId, setOrderId] = useState("");

  // Publicar
  const [customerName, setCustomerName] = useState("");
  const [customerPhone, setCustomerPhone] = useState("");
  const [dropoffAddress, setDropoffAddress] = useState("");
  const [dropoffPoint, setDropoffPoint] = useState<MapPoint | null>(null);
  const [confirmation, setConfirmation] = useState<{ point: MapPoint; branchId: string } | null>(
    null,
  );
  const confirmationRef = useRef<typeof confirmation>(null);
  const [quoteDistance, setQuoteDistance] = useState<number | null>(null);
  const [origin, setOrigin] = useState<{ branchId: string; point: MapPoint } | null>(null);
  const previousPointsRef = useRef(new Map<string, MapPoint>());
  const confirmedDropoff = confirmation?.branchId === branchId ? confirmation.point : null;
  const branchOrigin = origin?.branchId === branchId ? origin.point : null;

  function updateDropoffPoint(point: MapPoint | null) {
    setDropoffPoint(point);
    setConfirmation(null);
    confirmationRef.current = null;
    setMinimumFeeCop(null);
    setQuoteDistance(null);
    setQuoteSummary("");
  }

  useEffect(() => {
    if (!sessionUser || !restaurantId || !branchId) return;
    let alive = true;
    void callProxy<{ branchId: string; longitude: number; latitude: number }>(
      `restaurants/${encodeURIComponent(restaurantId)}/site`,
      "GET",
    )
      .then((site) => {
        const point = { lng: site.longitude, lat: site.latitude };
        if (alive && site.branchId === branchId && isInsideBounds(point)) {
          setOrigin({ branchId, point });
        }
      })
      .catch(() => {
        // La cotización reintenta el origen y muestra el error si no se puede verificar.
      });
    return () => {
      alive = false;
    };
  }, [sessionUser, restaurantId, branchId]);
  const [publishMode, setPublishMode] = useState<"OPEN" | "DIRECT">("OPEN");
  // ORDEN 041 (L4-B): sin marcar por defecto y se desmarca tras cada publicación (es por pedido).
  const [customerDataDeclared, setCustomerDataDeclared] = useState(false);
  const [contactNotice, setContactNotice] = useState<PresentedLegalNotice | null>(null);
  const [contactNoticeLoading, setContactNoticeLoading] = useState(false);
  const [restaurantTermsDocument, setRestaurantTermsDocument] =
    useState<PresentedLegalNotice | null>(null);
  const [restaurantTermsAccepted, setRestaurantTermsAccepted] = useState(false);
  const contactFetchVersion = useRef(0);

  const reloadContactDocuments = useCallback(async () => {
    const requestVersion = ++contactFetchVersion.current;
    setCustomerDataDeclared(false);
    setRestaurantTermsAccepted(false);
    setContactNotice(null);
    setRestaurantTermsDocument(null);
    setContactNoticeLoading(true);
    const [notice, terms] = await Promise.allSettled([
      callProxy<unknown>("legal-documents/current/ORDER_CONTACT_NOTICE", "GET"),
      callProxy<unknown>("legal-documents/current/TERMS_RESTAURANT", "GET"),
    ]);
    if (requestVersion !== contactFetchVersion.current) return;
    if (notice.status === "fulfilled")
      setContactNotice(readPresentedLegalNotice(notice.value, "ORDER_CONTACT_NOTICE"));
    if (terms.status === "fulfilled")
      setRestaurantTermsDocument(readPresentedLegalNotice(terms.value, "TERMS_RESTAURANT"));
    setContactNoticeLoading(false);
  }, []);

  useEffect(() => {
    if (!sessionUser || !orderId || pathname !== "/restaurante/nuevo-domicilio") return;
    void reloadContactDocuments();
    return () => {
      ++contactFetchVersion.current;
    };
  }, [sessionUser, orderId, pathname, reloadContactDocuments]);

  // La declaración solo cubre el destinatario y los datos del pedido que se mostraron.
  useEffect(() => {
    setCustomerDataDeclared(false);
  }, [branchId, customerName, customerPhone, dropoffAddress, confirmedDropoff]);

  useEffect(() => {
    setCustomerDataDeclared(false);
  }, [orderId, branchId, customerName, customerPhone, dropoffAddress]);

  // Recorrido
  const [myOrders, setMyOrders] = useState<RestaurantOrderSummary[]>([]);
  const [loadingOrders, setLoadingOrders] = useState(false);
  const [lastOrdersUpdatedAt, setLastOrdersUpdatedAt] = useState<number | null>(null);
  const [pollingHasError, setPollingHasError] = useState(false);
  const [changedOrderIds, setChangedOrderIds] = useState<ReadonlySet<string>>(() => new Set());
  const [orderStatusAnnouncement, setOrderStatusAnnouncement] = useState("");
  const [orderView, setOrderView] = useState<OrderView | null>(null);
  const [events, setEvents] = useState<OrderEvent[]>([]);
  const [trackingOrderId, setTrackingOrderId] = useState<string>("");
  const [trackingUrl, setTrackingUrl] = useState<string>("");
  const [trackingExpiresAt, setTrackingExpiresAt] = useState<string | null>(null);
  const [trackingSharePhone, setTrackingSharePhone] = useState<string | null>(null);
  const [trackingShareBusinessName, setTrackingShareBusinessName] = useState<string | null>(null);
  const [confirmCancelOrderId, setConfirmCancelOrderId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState<string>("");
  const [cancelError, setCancelError] = useState<string>("");
  const [republishNotice, setRepublishNotice] = useState<string>("");

  const myOrdersRef = useRef<RestaurantOrderSummary[]>([]);
  const orderViewRef = useRef<OrderView | null>(null);
  const previousOrderStatusesRef = useRef<Map<string, string> | null>(null);
  const previousOrderWavesRef = useRef<Map<string, number> | null>(null);
  const ordersRequestInFlightRef = useRef(false);
  const pollerRef = useRef<RestaurantOrderPoller | null>(null);

  useEffect(() => {
    myOrdersRef.current = myOrders;
    pollerRef.current?.sync();
  }, [myOrders]);

  useEffect(() => {
    orderViewRef.current = orderView;
  }, [orderView]);

  useEffect(() => {
    let active = true;
    let redirected = false;
    const storedRole = getStoredActiveRole();
    callProxy<SessionUser>("auth/me", "GET")
      .then((user) => {
        if (!active || !user.id) {
          return;
        }
        if (storedRole && storedRole !== "RESTAURANT") {
          redirected = true;
          router.replace(ROLE_BASE_PATH[storedRole]);
          return;
        }
        setStoredActiveRole("RESTAURANT");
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
    if (!checkingSession && !sessionUser && pathname !== "/restaurante") {
      router.replace("/restaurante");
    }
  }, [checkingSession, sessionUser, pathname, router]);

  const loadMyBranches = useCallback(async () => {
    setLoadingBranches(true);
    try {
      const data = await callProxy<{ branches?: RestaurantBranchItem[] }>("branches/mine", "GET");
      const list = Array.isArray(data.branches) ? data.branches : [];
      setBranches(list);
      const chosenBranch =
        list.length === 1
          ? list[0]
          : list.length > 1
            ? (list.find((b) => b.id === branchIdRef.current) ?? list[0])
            : undefined;
      if (chosenBranch) {
        setBranchId(chosenBranch.id);
        setRestaurantId(chosenBranch.restaurantId);
      }
    } catch {
      // Si el listado no responde en mocks parciales, conservamos el branchId actual.
    } finally {
      setLoadingBranches(false);
    }
  }, []);

  const refreshOrdersInternal = useCallback(
    async (options?: { background?: boolean; throwOnError?: boolean }) => {
      if (ordersRequestInFlightRef.current) {
        return;
      }
      const isBackground = options?.background === true;
      ordersRequestInFlightRef.current = true;
      if (!isBackground) {
        setLoadingOrders(true);
      }
      try {
        const data = await callProxy<{ orders?: RestaurantOrderSummary[] }>("orders/mine", "GET");
        const rawList = Array.isArray(data.orders) ? data.orders : [];
        const list: RestaurantOrderSummary[] = rawList.map((item) => {
          const parsedSearch =
            item.status === "SEEKING_COURIER" ? readOrderSearchStatus(item.search) : null;
          if (parsedSearch !== null) {
            return { ...item, search: parsedSearch };
          }
          const copy = { ...item };
          delete copy.search;
          return copy;
        });
        const announcements: string[] = [];
        if (previousOrderStatusesRef.current !== null) {
          const changes = detectOrderStatusChanges(previousOrderStatusesRef.current, list);
          if (changes.length > 0) {
            setChangedOrderIds(new Set(changes.map((change) => change.id)));
            announcements.push(...changes.map((change) => change.announcement));
          }
        }
        if (previousOrderWavesRef.current !== null) {
          const waveChanges = detectOrderWaveChanges(previousOrderWavesRef.current, list);
          if (waveChanges.length > 0) {
            announcements.push(...waveChanges.map((change) => change.announcement));
          }
        }
        if (announcements.length > 0) {
          setOrderStatusAnnouncement(announcements.join(". "));
        }
        previousOrderStatusesRef.current = buildOrderStatusMap(list);
        previousOrderWavesRef.current = buildOrderWaveMap(list);
        myOrdersRef.current = list;
        setMyOrders(list);
        setLastOrdersUpdatedAt(Date.now());
        setPollingHasError(false);

        const openDetail = orderViewRef.current;
        if (openDetail?.id) {
          try {
            const [view, evs] = await Promise.all([
              callProxy<OrderView>(`orders/${encodeURIComponent(openDetail.id)}`, "GET"),
              callProxy<{ events?: OrderEvent[] }>(
                `orders/${encodeURIComponent(openDetail.id)}/events`,
                "GET",
              ),
            ]);
            if (orderViewRef.current?.id === openDetail.id) {
              const parsedDetailSearch =
                view.status === "SEEKING_COURIER" ? readOrderSearchStatus(view.search) : null;
              if (parsedDetailSearch !== null) {
                setOrderView({ ...view, search: parsedDetailSearch });
              } else {
                const cleanDetail = { ...view };
                delete cleanDetail.search;
                setOrderView(cleanDetail);
              }
              if (Array.isArray(evs.events)) {
                setEvents(evs.events);
              }
            }
          } catch {
            // Si falla el detalle en un refresco silencioso, conservamos la vista actual.
          }
        }
      } catch (err) {
        if (options?.throwOnError) {
          throw err;
        }
        // Mantiene el estado actual si aún no hay membresía o falla la consulta manual.
      } finally {
        ordersRequestInFlightRef.current = false;
        if (!isBackground) {
          setLoadingOrders(false);
        }
        pollerRef.current?.sync();
      }
    },
    [],
  );

  const loadMyOrders = useCallback(async () => {
    await refreshOrdersInternal({ background: false, throwOnError: false });
  }, [refreshOrdersInternal]);

  useEffect(() => {
    function handlePasswordChangeRequired() {
      setSessionUser((prev) => (prev ? { ...prev, mustChangePassword: true } : prev));
    }
    window.addEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, handlePasswordChangeRequired);
    return () => {
      window.removeEventListener(PASSWORD_CHANGE_REQUIRED_EVENT, handlePasswordChangeRequired);
    };
  }, []);

  useEffect(() => {
    if (sessionUser && !sessionUser.mustChangePassword) {
      void loadMyBranches();
      void loadMyOrders();
    }
  }, [sessionUser, loadMyBranches, loadMyOrders]);

  useEffect(() => {
    if (!sessionUser || sessionUser.mustChangePassword) {
      pollerRef.current?.stop();
      pollerRef.current = null;
      return;
    }
    const poller = createRestaurantOrderPoller({
      runRefresh: () => refreshOrdersInternal({ background: true, throwOnError: true }),
      shouldPoll: () => hasNonTerminalRestaurantOrder(myOrdersRef.current),
      isVisible: () => typeof document === "undefined" || document.visibilityState === "visible",
      subscribeVisibility: (listener) => {
        if (typeof document === "undefined") {
          return () => {};
        }
        document.addEventListener("visibilitychange", listener);
        return () => {
          document.removeEventListener("visibilitychange", listener);
        };
      },
      onErrorStateChange: (hasError) => {
        setPollingHasError(hasError);
      },
    });
    pollerRef.current = poller;
    poller.sync();
    return () => {
      poller.stop();
      if (pollerRef.current === poller) {
        pollerRef.current = null;
      }
    };
  }, [sessionUser, refreshOrdersInternal]);

  const handleAuthenticated = useCallback((user: SessionUser) => {
    setStoredActiveRole("RESTAURANT");
    setSessionUser(user);
  }, []);

  const handleLoggedOut = useCallback(() => {
    pollerRef.current?.stop();
    pollerRef.current = null;
    previousOrderStatusesRef.current = null;
    previousOrderWavesRef.current = null;
    myOrdersRef.current = [];
    orderViewRef.current = null;
    clearStoredActiveRole();
    setSessionUser(null);
    setBranches([]);
    setBranchId("");
    setRestaurantId("");
    setMyOrders([]);
    setLastOrdersUpdatedAt(null);
    setPollingHasError(false);
    setChangedOrderIds(new Set());
    setOrderStatusAnnouncement("");
    setRepublishNotice("");
    setOrderView(null);
    setEvents([]);
    setTrackingOrderId("");
    setTrackingUrl("");
    setTrackingExpiresAt(null);
    setTrackingSharePhone(null);
    setTrackingShareBusinessName(null);
    setGeoConsentId(null);
    setGeoConsentChecked(false);
    setShowGeoConsent(false);
    setGeoConsentDoc(null);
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
      router.replace("/restaurante");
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

  function requestBrowserLocation(target: "branch" | "dropoff") {
    setErrorMessage("");
    setStatusMessage("");
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setErrorMessage("Tu navegador no soporta geolocalización.");
      return;
    }
    setBusyAction(`geo-${target}`);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lng = pos.coords.longitude.toFixed(6);
        const lat = pos.coords.latitude.toFixed(6);
        if (target === "branch") {
          setBranchLongitude(lng);
          setBranchLatitude(lat);
          setBranchGeoStatus(`Ubicación de sucursal: ${lat}, ${lng}`);
        } else {
          updateDropoffPoint({ lng: Number(lng), lat: Number(lat) });
          setDropoffGeoStatus(`Ubicación de entrega: ${lat}, ${lng}`);
        }
        setStatusMessage("Ubicación obtenida desde tu dispositivo.");
        setBusyAction(null);
      },
      (err) => {
        setErrorMessage(
          err.code === err.PERMISSION_DENIED
            ? "Permiso de ubicación denegado. Actívalo en tu navegador o escribe la dirección manualmente."
            : "No pudimos obtener tu ubicación actual.",
        );
        setBusyAction(null);
      },
      { enableHighAccuracy: true, timeout: 10000 },
    );
  }

  const loadGeoConsentDocument = useCallback(async (): Promise<CurrentLegalDocument | null> => {
    setLoadingGeoDoc(true);
    try {
      const docs = await callProxy<{
        documents?: CurrentLegalDocument[];
      }>("legal-documents/current", "GET");
      const found = findCurrentDocumentByKind(docs.documents, "GEOLOCATION_CONSENT");
      setGeoConsentDoc(found);
      return found;
    } catch {
      setGeoConsentDoc(null);
      return null;
    } finally {
      setLoadingGeoDoc(false);
    }
  }, []);

  useEffect(() => {
    if (!showGeoConsent) {
      return;
    }
    void loadGeoConsentDocument();
  }, [showGeoConsent, loadGeoConsentDocument]);

  async function handleAllowGeoConsent() {
    if (busyAction === "geo-consent") {
      return;
    }
    setErrorMessage("");
    if (!geoConsentChecked) {
      setErrorMessage("Marca la casilla de autorización de geolocalización antes de continuar.");
      return;
    }
    setBusyAction("geo-consent");
    let grantedSuccessfully = false;
    try {
      if (sessionUser) {
        let geoDoc = geoConsentDoc;
        if (!geoDoc?.id) {
          const docs = await callProxy<{
            documents?: CurrentLegalDocument[];
          }>("legal-documents/current", "GET");
          geoDoc = docs.documents?.find((doc) => doc.kind === "GEOLOCATION_CONSENT") ?? null;
          setGeoConsentDoc(geoDoc);
        }
        if (!geoDoc?.id) {
          setErrorMessage(GEO_CONSENT_UNAVAILABLE_MESSAGE);
          return;
        }
        const granted = await callProxy<{ id: string }>("consents", "POST", {
          legalDocumentId: geoDoc.id,
          purpose: "GEOLOCATION",
          channel: "WEB",
        });
        setGeoConsentId(granted.id);
      }
      grantedSuccessfully = true;
      setShowGeoConsent(false);
    } catch (err) {
      const resolved = resolveGeolocationConsentError(err);
      if (resolved.shouldUncheckConsent) {
        setGeoConsentChecked(false);
      }
      if (resolved.shouldRefetchCurrent) {
        await loadGeoConsentDocument();
      }
      setErrorMessage(resolved.message);
    } finally {
      setBusyAction((current) => (current === "geo-consent" ? null : current));
    }
    if (grantedSuccessfully) {
      requestBrowserLocation("dropoff");
    }
  }

  async function handleRevokeGeoConsent() {
    if (!geoConsentId) {
      return;
    }
    await runAction("revoke-geo", async () => {
      try {
        await callProxy<unknown>(`consents/${encodeURIComponent(geoConsentId)}/revoke`, "POST", {});
        setGeoConsentId(null);
        setGeoConsentChecked(false);
        setStatusMessage("Consentimiento de geolocalización revocado.");
      } catch (err) {
        const resolved = resolveRevokeGeolocationError(err);
        if (resolved.alreadyRevoked) {
          setGeoConsentId(null);
          setGeoConsentChecked(false);
          setStatusMessage(resolved.message);
          return;
        }
        throw new Error(resolved.message, { cause: err });
      }
    });
  }

  async function handleCreateBranch(e: FormEvent) {
    e.preventDefault();
    await runAction("branch", async () => {
      const payload: CreateRestaurantPayload = {
        legalName,
        tradeName,
        nit,
        email: siteEmail,
        phoneE164: sitePhoneE164,
        establishmentName,
        branchName,
        addressLine,
        longitude: Number(branchLongitude),
        latitude: Number(branchLatitude),
      };
      const data = await callProxy<{ id: string; branchId: string; status?: string }>(
        "restaurants",
        "POST",
        payload,
      );
      setRestaurantId(data.id);
      setBranchId(data.branchId);
      setBranches((prev) => [
        {
          id: data.branchId,
          restaurantId: data.id,
          restaurantName: tradeName || legalName,
          establishmentName,
          name: branchName,
          addressLine,
          publicPhone: null,
          membershipRole: "OWNER",
          status: "DRAFT",
          restaurantStatus: data.status ?? "DRAFT",
        },
        ...prev.filter((b) => b.id !== data.branchId),
      ]);
      await loadMyBranches();
      setStatusMessage("Sucursal creada y seleccionada.");
    });
  }

  function toggleHoursWeekday(weekday: number) {
    setHoursWeekdays((prev) =>
      prev.includes(weekday)
        ? prev.filter((day) => day !== weekday)
        : [...prev, weekday].sort((a, b) => a - b),
    );
  }

  const selectedBranch = branches.find((b) => b.id === branchId) ?? branches[0];
  const selectedBranchId = selectedBranch?.id;
  const selectedBranchHoursSignature = branchHoursSignature(selectedBranch?.hours);
  const restaurantInactiveMessage = getRestaurantInactiveMessage(selectedBranch);
  const restaurantNotActive = isRestaurantOrBranchInactive(selectedBranch);
  const activeOrderReferenceCode =
    orderView?.referenceCode ??
    myOrders.find((item) => item.id === (orderView?.id ?? orderId))?.referenceCode ??
    null;

  useEffect(() => {
    if (!selectedBranchId) {
      return;
    }
    const hydrated = hydrateBranchHoursForm(
      parseBranchHoursSignature(selectedBranchHoursSignature),
    );
    setHoursWeekdays(hydrated.weekdays);
    setOpensTime(hydrated.opensTime);
    setClosesTime(hydrated.closesTime);
    setHoursMixedNotice(hydrated.notice);
  }, [selectedBranchId, selectedBranchHoursSignature]);

  async function handleSaveBranchHours(e: FormEvent) {
    e.preventDefault();
    const targetBranchId = selectedBranch?.id ?? branchId;
    if (!targetBranchId) {
      setErrorMessage("Primero crea o selecciona una sucursal.");
      return;
    }
    const built = buildBranchHoursSlots({
      weekdays: hoursWeekdays,
      opensTime,
      closesTime,
    });
    if (!built.ok) {
      setErrorMessage(built.message);
      return;
    }
    await runAction("hours", async () => {
      await callProxy<{ replaced: number }>(
        `branches/${encodeURIComponent(targetBranchId)}/hours`,
        "PUT",
        { slots: built.slots },
      );
      await loadMyBranches();
      setStatusMessage("Horario guardado correctamente.");
    });
  }

  async function handleActivateBranch() {
    const targetBranchId = selectedBranch?.id ?? branchId;
    if (!targetBranchId) {
      setErrorMessage("Primero crea o selecciona una sucursal.");
      return;
    }
    await runAction("activate-branch", async () => {
      await callProxy<{ status: string }>(
        `branches/${encodeURIComponent(targetBranchId)}/activate`,
        "POST",
        {},
      );
      await loadMyBranches();
      setStatusMessage("Sucursal activada correctamente.");
    });
  }

  async function handleSubmitRestaurant() {
    const targetRestaurantId = selectedBranch?.restaurantId ?? restaurantId;
    if (!targetRestaurantId) {
      setErrorMessage("Primero crea tu restaurante y sucursal.");
      return;
    }
    await runAction("submit-restaurant", async () => {
      await callProxy<{ status: string }>(
        `restaurants/${encodeURIComponent(targetRestaurantId)}/submit`,
        "POST",
        {},
      );
      await loadMyBranches();
      setStatusMessage("Registro enviado a revisión. DOMIGOO revisará tu solicitud.");
    });
  }

  useEffect(() => {
    setMinimumFeeCop(null);
    setQuoteDistance(null);
    setQuoteSummary("");
  }, [branchId]);

  async function quoteConfirmed(entry: NonNullable<typeof confirmation>) {
    await runAction("quote", async () => {
      if (!restaurantId || !entry.branchId) {
        throw new Error("Selecciona una sucursal para poder cotizar.");
      }
      const site = await callProxy<{ branchId: string; longitude: number; latitude: number }>(
        `restaurants/${encodeURIComponent(restaurantId)}/site`,
        "GET",
      );
      const point = { lng: site.longitude, lat: site.latitude };
      if (site.branchId !== entry.branchId || !isInsideBounds(point)) {
        throw new Error(
          "No pudimos verificar la ubicación de esta sucursal. Selecciona una sede con punto confirmado.",
        );
      }
      if (confirmationRef.current !== entry || branchIdRef.current !== entry.branchId) return;
      const payload: QuotePayload = {
        origin: { longitude: point.lng, latitude: point.lat },
        destination: { longitude: entry.point.lng, latitude: entry.point.lat },
        at: new Date().toISOString(),
      };
      const data = await callProxy<{ deliveryFeeCop: number; distanceMeters?: number }>(
        "tariffs/quote",
        "POST",
        payload,
      );
      if (confirmationRef.current !== entry || branchIdRef.current !== entry.branchId) return;
      setOrigin({ branchId: entry.branchId, point });
      setMinimumFeeCop(data.deliveryFeeCop);
      setQuoteDistance(data.distanceMeters ?? null);
      setDeliveryFeeCop(String(data.deliveryFeeCop));
      setQuoteSummary(`Tarifa mínima publicada: ${formatCop(data.deliveryFeeCop)}`);
      setStatusMessage("Cotización calculada.");
    });
  }

  async function confirmDropoffPoint() {
    if (dropoffPoint === null || !isInsideBounds(dropoffPoint) || !branchId) return;
    const entry = { point: dropoffPoint, branchId };
    confirmationRef.current = entry;
    setConfirmation(entry);
    await quoteConfirmed(entry);
  }

  async function handleQuote() {
    const entry = confirmationRef.current;
    if (!entry || entry.branchId !== branchId) {
      setErrorMessage("Confirma el punto de entrega en el mapa.");
      return;
    }
    await quoteConfirmed(entry);
  }

  async function handleCreateDraft(e: FormEvent) {
    e.preventDefault();
    if (!branchId) {
      setErrorMessage("Primero crea o selecciona una sucursal en Mi negocio.");
      return;
    }
    if (restaurantNotActive) {
      setErrorMessage(restaurantInactiveMessage ?? RESTAURANT_INACTIVE_MESSAGE);
      return;
    }
    const feeError = validateAgreedDeliveryFee(deliveryFeeCop, minimumFeeCop);
    if (feeError !== null) {
      setErrorMessage(feeError);
      return;
    }
    await runAction("draft", async () => {
      try {
        const data = await callProxy<{ id: string; status: string }>("orders", "POST", {
          branchId,
          foodAmountCop: Number(foodAmountCop),
          deliveryFeeCop: Number(deliveryFeeCop),
          paymentMethod,
        });
        setOrderId(data.id);
        setOrderView({ id: data.id, status: data.status });
        setStatusMessage("Borrador creado.");
        await loadMyOrders();
      } catch (err) {
        throw new Error(
          resolveRestaurantOrderActionError(err, "No se pudo crear el borrador.", selectedBranch),
          { cause: err },
        );
      }
    });
  }

  async function handlePublish(e: FormEvent) {
    e.preventDefault();
    if (restaurantNotActive) {
      setErrorMessage(restaurantInactiveMessage ?? RESTAURANT_INACTIVE_MESSAGE);
      return;
    }
    if (!customerDataDeclared || !contactNotice || contactNoticeLoading) {
      setErrorMessage(CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE);
      return;
    }
    if (confirmedDropoff === null || minimumFeeCop === null) {
      setErrorMessage(
        "Confirma el punto de entrega en el mapa y cotiza el domicilio antes de publicar.",
      );
      return;
    }
    if (publishMode === "DIRECT" && !courierId) {
      setErrorMessage("Selecciona un domiciliario disponible o publica para todos.");
      return;
    }
    await runAction("publish", async () => {
      const basePayload =
        publishMode === "DIRECT"
          ? {
              mode: "DIRECT",
              courierId,
              customerName,
              customerPhone,
              dropoffAddress,
              longitude: confirmedDropoff.lng,
              latitude: confirmedDropoff.lat,
            }
          : {
              mode: "OPEN",
              customerName,
              customerPhone,
              dropoffAddress,
              longitude: confirmedDropoff.lng,
              latitude: confirmedDropoff.lat,
            };
      const payload = withCustomerDataDeclaration(
        {
          ...basePayload,
          ...(restaurantTermsAccepted && restaurantTermsDocument
            ? {
                restaurantTermsAccepted: true,
                restaurantTermsDocumentId: restaurantTermsDocument.id,
              }
            : {}),
        },
        customerDataDeclared,
        contactNotice,
      );
      if (payload === null) {
        throw new Error(CUSTOMER_DATA_DECLARATION_REQUIRED_MESSAGE);
      }
      try {
        const data = await callProxy<{
          id?: string;
          status: string;
          deliveryFeeCop?: number;
          search?: OrderSearchStatus;
        }>(`orders/${encodeURIComponent(orderId)}/publish`, "POST", payload);
        const publishedId = typeof data.id === "string" && data.id.length > 0 ? data.id : orderId;
        const parsedSearch =
          data.status === "SEEKING_COURIER" ? readOrderSearchStatus(data.search) : null;
        setCustomerDataDeclared(false);
        setRepublishNotice("");
        setOrderId(publishedId);
        setOrderView({
          id: publishedId,
          status: data.status,
          ...(typeof data.deliveryFeeCop === "number"
            ? { deliveryFeeCop: data.deliveryFeeCop }
            : {}),
          ...(parsedSearch !== null ? { search: parsedSearch } : {}),
        });
        if (orderId) previousPointsRef.current.set(orderId, confirmedDropoff);
        setStatusMessage(
          data.status === "SEEKING_COURIER"
            ? "Pedido publicado. Estamos buscando domiciliario."
            : `Pedido publicado: ${orderStatusLabel(data.status)}`,
        );
        await loadMyOrders();
        router.push("/restaurante/pedidos");
      } catch (err) {
        if (
          err instanceof ProxyError &&
          (err.code === "LEGAL_DOCUMENT_NOT_CURRENT" ||
            err.code === "RESTAURANT_TERMS_ACCEPTANCE_REQUIRED")
        ) {
          await reloadContactDocuments();
          throw new Error(
            "Revisa los textos vigentes. Si el aviso cambió, solicita nuevamente la autorización al cliente.",
            { cause: err },
          );
        }
        throw new Error(
          resolveRestaurantOrderActionError(err, "No se pudo publicar el pedido.", selectedBranch),
          { cause: err },
        );
      }
    });
  }

  async function handleRepublishOrder(targetOrder: RestaurantOrderSummary) {
    await runAction("republish", async () => {
      let detail: OrderView | null = null;
      try {
        detail = await callProxy<OrderView>(`orders/${encodeURIComponent(targetOrder.id)}`, "GET");
      } catch {
        // Si no se pudo leer el detalle, precargamos con los campos del resumen y dejamos vacíos los faltantes.
      }
      const prefill = buildRepublishPrefill(detail, targetOrder);
      const matchedBranch = branches.find((b) => b.name === targetOrder.branchName);
      if (matchedBranch) {
        setBranchId(matchedBranch.id);
      }
      setFoodAmountCop(prefill.foodAmountCop);
      setDeliveryFeeCop(prefill.deliveryFeeCop);
      setPaymentMethod(prefill.paymentMethod);
      setCustomerName(prefill.customerName);
      setCustomerPhone(prefill.customerPhone);
      setDropoffAddress(prefill.dropoffAddress);
      updateDropoffPoint(previousPointsRef.current.get(targetOrder.id) ?? null);
      setPublishMode(prefill.publishMode);
      setCourierId("");
      // ORDEN 041: las declaraciones/consentimientos por pedido SIEMPRE quedan sin marcar.
      setCustomerDataDeclared(prefill.customerDataDeclared);
      setGeoConsentChecked(prefill.geoConsentChecked);
      setShowGeoConsent(false);
      setOrderId("");
      setOrderView(null);
      setEvents([]);
      setMinimumFeeCop(null);
      setQuoteSummary("");
      setRepublishNotice(REPUBLISH_PREFILL_NOTICE);
      router.push("/restaurante/nuevo-domicilio");
    });
  }

  async function handleRefreshOrder(targetOrderId?: string) {
    const id = targetOrderId ?? orderId;
    if (!id) return;
    setOrderId(id);
    await runAction("refresh", async () => {
      const [view, evs] = await Promise.all([
        callProxy<OrderView>(`orders/${encodeURIComponent(id)}`, "GET"),
        callProxy<{ events: OrderEvent[] }>(`orders/${encodeURIComponent(id)}/events`, "GET"),
      ]);
      const parsedSearch =
        view.status === "SEEKING_COURIER" ? readOrderSearchStatus(view.search) : null;
      if (parsedSearch !== null) {
        setOrderView({ ...view, search: parsedSearch });
      } else {
        const cleanView = { ...view };
        delete cleanView.search;
        setOrderView(cleanView);
      }
      setEvents(evs.events);
    });
  }

  async function handleCreateTrackingLink(targetOrderId?: string) {
    const id = targetOrderId ?? orderId;
    if (!id) return;
    setOrderId(id);
    await runAction("tracking", async () => {
      const res = await callProxy<{ token: string; expiresAt?: string }>(
        `orders/${encodeURIComponent(id)}/tracking-link`,
        "POST",
        {},
      );
      const absoluteUrl = buildAbsoluteTrackingUrl(window.location.origin, res.token);
      let resolvedPhone: string | null =
        orderView?.id === id && typeof orderView.customerPhone === "string"
          ? orderView.customerPhone
          : null;
      if (
        resolvedPhone === null &&
        (orderView?.id !== id || orderView.customerPhone === undefined)
      ) {
        try {
          const detail = await callProxy<OrderView>(`orders/${encodeURIComponent(id)}`, "GET");
          setOrderView(detail);
          resolvedPhone = typeof detail.customerPhone === "string" ? detail.customerPhone : null;
        } catch {
          // Si no se puede consultar el detalle, mostramos igual el enlace y WhatsApp abre sin número.
        }
      }
      const orderItem = myOrders.find((item) => item.id === id);
      const matchedBranch =
        (orderItem ? branches.find((branch) => branch.name === orderItem.branchName) : undefined) ??
        selectedBranch;
      const businessName = resolveTrackingShareBusinessName({
        restaurantName: matchedBranch?.restaurantName,
        branchName: orderItem?.branchName ?? matchedBranch?.name,
      });
      setTrackingOrderId(id);
      setTrackingUrl(absoluteUrl);
      setTrackingExpiresAt(typeof res.expiresAt === "string" ? res.expiresAt : null);
      setTrackingSharePhone(resolvedPhone);
      setTrackingShareBusinessName(businessName);
      setStatusMessage("Enlace público de seguimiento generado.");
    });
  }

  async function handleCancelOrder(targetOrderId: string) {
    const trimmedReason = cancelReason.trim();
    if (!targetOrderId || !trimmedReason) return;
    setCancelError("");
    await runAction("cancel", async () => {
      try {
        const res = await callProxy<{ status: string }>(
          `orders/${encodeURIComponent(targetOrderId)}/cancel`,
          "POST",
          { reason: trimmedReason },
        );
        setConfirmCancelOrderId(null);
        setCancelReason("");
        setCancelError("");
        if (orderView?.id === targetOrderId) {
          if (orderView.status === "DRAFT" && orderId === targetOrderId) {
            setOrderId("");
          }
          const nextOrderView: OrderView = { ...orderView, status: res.status };
          delete nextOrderView.search;
          setOrderView(nextOrderView);
        }
        setStatusMessage(`Pedido cancelado: ${orderStatusLabel(res.status)}`);
        await loadMyOrders();
      } catch (err) {
        const msg = err instanceof Error ? err.message : "No se pudo cancelar el pedido.";
        setCancelError(msg);
        throw err;
      }
    });
  }

  async function handleRevokeTrackingLink(targetOrderId?: string): Promise<boolean> {
    const id = targetOrderId || trackingOrderId || orderId;
    if (!id) return false;
    setErrorMessage("");
    setStatusMessage("");
    setBusyAction("revoke-tracking");
    try {
      await callProxy<{ revoked?: boolean }>(
        `orders/${encodeURIComponent(id)}/tracking-link/revoke`,
        "POST",
        {},
      );
      setTrackingOrderId("");
      setTrackingUrl("");
      setTrackingExpiresAt(null);
      setTrackingSharePhone(null);
      setTrackingShareBusinessName(null);
      setStatusMessage(TRACKING_REVOKE_SUCCESS_MESSAGE);
      return true;
    } catch (err) {
      setErrorMessage(
        err instanceof Error
          ? err.message
          : "No pudimos revocar el enlace en este momento. Intenta de nuevo.",
      );
      return false;
    } finally {
      setBusyAction(null);
    }
  }

  if (checkingSession) {
    return (
      <div className="dg-card">
        <p className="dg-muted" style={{ margin: 0 }}>
          Verificando sesión de restaurante...
        </p>
      </div>
    );
  }

  if (!sessionUser) {
    if (pathname !== "/restaurante") {
      return (
        <div className="dg-card">
          <p className="dg-muted" style={{ margin: 0 }}>
            Redirigiendo al acceso de restaurante...
          </p>
        </div>
      );
    }
    return (
      <div className="dg-stack">
        <div className="dg-card">
          <span className="dg-badge" style={{ marginBottom: "8px" }}>
            Soy restaurante · Tocancipá
          </span>
          <h1 style={{ margin: "4px 0 8px", fontSize: "clamp(1.4rem, 3vw, 1.9rem)" }}>
            {appName} — Portal de Restaurantes
          </h1>
          <p className="dg-muted" style={{ margin: 0 }}>
            Inicia sesión o registra tu restaurante para administrar sucursales y domicilios.
          </p>
        </div>

        <RoleAuthCard
          accountRole="RESTAURANT"
          roleTitle="Acceso de restaurante"
          roleSubtitle="Inicia sesión o crea tu cuenta de restaurante con correo o teléfono (+57...)."
          identifierPlaceholder="restaurante@ejemplo.com"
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
        roleTitle={`${appName} · Restaurante`}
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
    <RestaurantContext.Provider
      value={{
        appName,
        sessionUser,
        statusMessage,
        errorMessage,
        busyAction,
        loggingOut,
        handleLogout,
        showGeoConsent,
        setShowGeoConsent,
        geoConsentChecked,
        setGeoConsentChecked,
        geoConsentId,
        geoConsentDoc,
        loadingGeoDoc,
        loadGeoConsentDocument,
        branchGeoStatus,
        dropoffGeoStatus,
        requestBrowserLocation,
        handleAllowGeoConsent,
        handleRevokeGeoConsent,
        legalName,
        setLegalName,
        tradeName,
        setTradeName,
        nit,
        setNit,
        siteEmail,
        setSiteEmail,
        sitePhoneE164,
        setSitePhoneE164,
        establishmentName,
        setEstablishmentName,
        branchName,
        setBranchName,
        addressLine,
        setAddressLine,
        branchLongitude,
        branchLatitude,
        restaurantId,
        branchId,
        setBranchId,
        branches,
        selectedBranch,
        loadingBranches,
        restaurantNotActive,
        restaurantInactiveMessage,
        hoursWeekdays,
        toggleHoursWeekday,
        opensTime,
        setOpensTime,
        closesTime,
        setClosesTime,
        hoursMixedNotice,
        loadMyBranches,
        handleCreateBranch,
        handleSaveBranchHours,
        handleActivateBranch,
        handleSubmitRestaurant,
        foodAmountCop,
        setFoodAmountCop,
        deliveryFeeCop,
        setDeliveryFeeCop,
        paymentMethod,
        setPaymentMethod,
        quoteSummary,
        minimumFeeCop,
        orderId,
        setOrderId,
        activeOrderReferenceCode,
        handleQuote,
        handleCreateDraft,
        customerName,
        setCustomerName,
        customerPhone,
        setCustomerPhone,
        dropoffAddress,
        setDropoffAddress,
        dropoffPoint,
        confirmedDropoff,
        branchOrigin,
        quoteDistance,
        updateDropoffPoint,
        confirmDropoffPoint,
        publishMode,
        setPublishMode,
        customerDataDeclared,
        setCustomerDataDeclared,
        contactNotice,
        contactNoticeLoading,
        reloadContactDocuments,
        restaurantTermsDocument,
        restaurantTermsAccepted,
        setRestaurantTermsAccepted,
        courierId,
        setCourierId,
        handlePublish,
        myOrders,
        loadingOrders,
        loadMyOrders,
        lastOrdersUpdatedAt,
        pollingHasError,
        changedOrderIds,
        orderStatusAnnouncement,
        orderView,
        events,
        trackingOrderId,
        trackingUrl,
        trackingExpiresAt,
        trackingWhatsAppUrl: trackingUrl
          ? buildTrackingWhatsAppUrl({
              trackingUrl,
              customerPhone: trackingSharePhone,
              businessName: trackingShareBusinessName,
            })
          : "",
        handleRefreshOrder,
        handleCreateTrackingLink,
        handleRevokeTrackingLink,
        confirmCancelOrderId,
        setConfirmCancelOrderId,
        cancelReason,
        setCancelReason,
        cancelError,
        setCancelError,
        handleCancelOrder,
        republishNotice,
        handleRepublishOrder,
      }}
    >
      <RolePanelShell
        roleBadge="Restaurante"
        roleHeading={`${appName} — Portal de Restaurantes`}
        navItems={RESTAURANT_NAV_ITEMS}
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
    </RestaurantContext.Provider>
  );
}

function useRestaurantPortal() {
  const ctx = useContext(RestaurantContext);
  if (!ctx) {
    throw new Error("useRestaurantPortal debe usarse dentro de RestaurantPortalShell");
  }
  return ctx;
}

export function RestaurantHomeScreen() {
  const {
    selectedBranch,
    orderId,
    activeOrderReferenceCode,
    orderView,
    restaurantNotActive,
    restaurantInactiveMessage,
  } = useRestaurantPortal();

  return (
    <div className="dg-stack" data-testid="restaurante-home-screen">
      {restaurantNotActive ? (
        <div
          role="status"
          className="dg-alert dg-alert--info"
          data-testid="restaurante-inactivo-banner"
          style={{ marginBottom: 0 }}
        >
          {restaurantInactiveMessage ?? RESTAURANT_INACTIVE_MESSAGE}
        </div>
      ) : null}

      <div className="dg-card">
        <span className="dg-badge" style={{ marginBottom: "8px" }}>
          Inicio · Restaurante
        </span>
        <h1 style={{ margin: "4px 0 8px", fontSize: "clamp(1.35rem, 3vw, 1.75rem)" }}>
          Resumen de tu operación
        </h1>
        <p className="dg-muted" style={{ margin: 0 }}>
          Configura tu sucursal, crea y publica nuevos domicilios por pasos y consulta el recorrido
          en tiempo real.
        </p>
        <div className="dg-btn-row" style={{ marginTop: "14px" }}>
          <span className="dg-pill">
            Sucursal:{" "}
            {selectedBranch
              ? `${selectedBranch.restaurantName} — ${selectedBranch.name}`
              : "Pendiente por configurar"}
          </span>
          <span className="dg-pill">
            Pedido activo:{" "}
            {orderId
              ? `${activeOrderReferenceCode ? `#${activeOrderReferenceCode}` : "En curso"} (${orderView?.status ? orderStatusLabel(orderView.status) : "—"})`
              : "Ninguno"}
          </span>
        </div>
      </div>

      <div className="dg-grid-2">
        <Link href="/restaurante/negocio" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Mi negocio y sucursal</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Registra razón social, NIT, establecimiento y ubicación de tu sucursal.
          </p>
        </Link>

        <Link
          href="/restaurante/nuevo-domicilio"
          className="dg-card"
          style={{ textDecoration: "none" }}
        >
          <h2 style={{ marginBottom: "6px" }}>Nuevo domicilio</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Asistente por pasos: cotizar envío, crear borrador y publicar oferta.
          </p>
        </Link>

        <Link href="/restaurante/pedidos" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Pedidos activos y seguimiento</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Consulta estado, PIN de recogida, eventos y genera el enlace público.
          </p>
        </Link>

        <Link href="/restaurante/cuenta" className="dg-card" style={{ textDecoration: "none" }}>
          <h2 style={{ marginBottom: "6px" }}>Mi cuenta</h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            Revisa tu sesión, permisos de geolocalización y documentos legales.
          </p>
        </Link>
      </div>
    </div>
  );
}

export function RestaurantNegocioScreen() {
  const {
    sessionUser,
    busyAction,
    legalName,
    setLegalName,
    tradeName,
    setTradeName,
    nit,
    setNit,
    siteEmail,
    setSiteEmail,
    sitePhoneE164,
    setSitePhoneE164,
    establishmentName,
    setEstablishmentName,
    branchName,
    setBranchName,
    addressLine,
    setAddressLine,
    branchLongitude,
    branchLatitude,
    branchGeoStatus,
    setBranchId,
    branches,
    selectedBranch,
    restaurantNotActive,
    restaurantInactiveMessage,
    hoursWeekdays,
    toggleHoursWeekday,
    opensTime,
    setOpensTime,
    closesTime,
    setClosesTime,
    hoursMixedNotice,
    loadMyBranches,
    requestBrowserLocation,
    handleCreateBranch,
    handleSaveBranchHours,
    handleActivateBranch,
    handleSubmitRestaurant,
  } = useRestaurantPortal();

  const activeBranch = selectedBranch;
  const returnedNotice = getRestaurantReturnedNotice(activeBranch);
  const activeBranchId = activeBranch?.id;
  const activeBranchPublicPhone = activeBranch?.publicPhone ?? "";
  const activeBranchPublicPhoneAuthorized = activeBranch?.publicPhoneAuthorized === true;
  const [publicPhoneState, dispatchPublicPhone] = useReducer(
    publicPhoneEditorReducer,
    undefined,
    () =>
      createPublicPhoneEditorState(
        activeBranchId,
        activeBranchPublicPhone,
        activeBranchPublicPhoneAuthorized,
      ),
  );

  useEffect(() => {
    dispatchPublicPhone({
      type: "sync_branch",
      branchId: activeBranchId,
      publicPhone: activeBranchPublicPhone,
      publicationAuthorized: activeBranchPublicPhoneAuthorized,
    });
  }, [activeBranchId, activeBranchPublicPhone, activeBranchPublicPhoneAuthorized]);

  async function handleSavePublicPhone(e: FormEvent) {
    e.preventDefault();
    if (!activeBranch) {
      return;
    }
    if (!publicPhoneState.publicationConsent) {
      // ORDEN 042: guardar con la casilla desmarcada deja de publicar el número vigente (se quita y
      // la API revoca la autorización); si no hay número publicado, se pide marcar la casilla.
      if (activeBranch.publicPhone) {
        await handleClearPublicPhone(PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE);
        return;
      }
      dispatchPublicPhone({ type: "save_error", message: PUBLIC_PHONE_CONSENT_REQUIRED_MESSAGE });
      return;
    }
    const validated = normalizeAndValidateClientPublicPhone(publicPhoneState.inputValue);
    if (!validated.ok) {
      dispatchPublicPhone({ type: "save_error", message: validated.message });
      return;
    }
    dispatchPublicPhone({ type: "save_start" });
    try {
      const updated = await saveBranchPublicPhone({
        restaurantId: activeBranch.restaurantId,
        branchId: activeBranch.id,
        publicPhone: validated.value,
        publicationConsent: true,
      });
      await loadMyBranches();
      dispatchPublicPhone({ type: "save_success", publicPhone: updated.publicPhone ?? "" });
    } catch (err) {
      dispatchPublicPhone({ type: "save_error", message: resolvePublicPhoneSaveError(err) });
    }
  }

  async function handleClearPublicPhone(successMessage?: string) {
    if (!activeBranch) {
      return;
    }
    dispatchPublicPhone({ type: "clear_start" });
    try {
      await clearBranchPublicPhone({
        restaurantId: activeBranch.restaurantId,
        branchId: activeBranch.id,
      });
      await loadMyBranches();
      dispatchPublicPhone(
        successMessage === undefined
          ? { type: "clear_success" }
          : { type: "clear_success", message: successMessage },
      );
    } catch (err) {
      dispatchPublicPhone({ type: "clear_error", message: resolvePublicPhoneSaveError(err) });
    }
  }

  return (
    <div className="dg-stack" data-testid="restaurante-negocio-screen">
      {activeBranch ? (
        <section
          className="dg-card dg-stack"
          aria-labelledby="restaurant-onboarding-title"
          data-testid="restaurante-alta-card"
        >
          <div>
            <span className="dg-badge" style={{ marginBottom: "8px" }}>
              Activación · Sucursal
            </span>
            <h2 id="restaurant-onboarding-title" style={{ margin: "4px 0 6px" }}>
              Estado y horario de tu negocio
            </h2>
            <p className="dg-muted" style={{ margin: 0 }}>
              Configura el horario de tu sucursal, actívala y envía tu registro para que DOMIGOO lo
              apruebe.
            </p>
          </div>

          {branches.length > 1 ? (
            <label className="dg-field" htmlFor="negocio-branch-select">
              <span>Sucursal a configurar</span>
              <select
                id="negocio-branch-select"
                className="dg-select"
                value={activeBranch.id}
                onChange={(e) => {
                  setBranchId(e.target.value);
                }}
              >
                {branches.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.restaurantName} — {b.name} ({branchStatusLabel(b.status)})
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <div className="dg-btn-row">
            <span className="dg-pill" data-testid="restaurant-status-pill">
              Restaurante: {restaurantStatusLabel(activeBranch.restaurantStatus)}
            </span>
            <span className="dg-pill" data-testid="branch-status-pill">
              Sucursal ({activeBranch.name}): {branchStatusLabel(activeBranch.status)}
            </span>
          </div>

          {returnedNotice !== null ? (
            <div
              role="status"
              className="dg-alert dg-alert--error"
              data-testid="restaurant-returned-notice"
              style={{ marginBottom: 0 }}
            >
              {returnedNotice}
            </div>
          ) : restaurantNotActive ? (
            <div role="status" className="dg-alert dg-alert--info" style={{ marginBottom: 0 }}>
              {restaurantInactiveMessage ?? RESTAURANT_INACTIVE_MESSAGE}
            </div>
          ) : null}

          <form
            onSubmit={(e) => {
              void handleSaveBranchHours(e);
            }}
            className="dg-stack"
            data-testid="branch-hours-form"
          >
            {hoursMixedNotice ? (
              <div
                role="status"
                className="dg-alert dg-alert--info"
                data-testid="branch-hours-mixed-notice"
                style={{ marginBottom: 0 }}
              >
                {hoursMixedNotice}
              </div>
            ) : null}
            <fieldset style={{ border: 0, margin: 0, padding: 0, minWidth: 0 }}>
              <legend
                style={{
                  fontSize: "0.92rem",
                  fontWeight: 600,
                  marginBottom: "8px",
                  color: "var(--dg-text)",
                }}
              >
                Días de atención
              </legend>
              <div className="dg-weekday-grid">
                {WEEKDAY_OPTIONS.map((day) => (
                  <label key={day.weekday} className="dg-weekday-option">
                    <input
                      type="checkbox"
                      checked={hoursWeekdays.includes(day.weekday)}
                      onChange={() => {
                        toggleHoursWeekday(day.weekday);
                      }}
                    />
                    <span>{day.label}</span>
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="branch-opens-time">
                <span>Hora de apertura</span>
                <input
                  id="branch-opens-time"
                  className="dg-input"
                  type="time"
                  value={opensTime}
                  onChange={(e) => {
                    setOpensTime(e.target.value);
                  }}
                  required
                />
              </label>
              <label className="dg-field" htmlFor="branch-closes-time">
                <span>Hora de cierre</span>
                <input
                  id="branch-closes-time"
                  className="dg-input"
                  type="time"
                  value={closesTime}
                  onChange={(e) => {
                    setClosesTime(e.target.value);
                  }}
                  required
                />
              </label>
            </div>

            <div className="dg-btn-row">
              <button
                type="submit"
                className="dg-btn"
                data-testid="save-branch-hours-btn"
                disabled={!sessionUser || busyAction === "hours"}
              >
                {busyAction === "hours" ? "Guardando horario..." : "Guardar horario"}
              </button>

              {activeBranch.status !== "ACTIVE" ? (
                <button
                  type="button"
                  className="dg-btn dg-btn--accent"
                  data-testid="activate-branch-btn"
                  disabled={!sessionUser || busyAction === "activate-branch"}
                  onClick={() => {
                    void handleActivateBranch();
                  }}
                >
                  {busyAction === "activate-branch" ? "Activando sucursal..." : "Activar sucursal"}
                </button>
              ) : null}

              {activeBranch.restaurantStatus === "DRAFT" ? (
                <button
                  type="button"
                  className="dg-btn dg-btn--secondary"
                  data-testid="submit-restaurant-btn"
                  disabled={!sessionUser || busyAction === "submit-restaurant"}
                  onClick={() => {
                    void handleSubmitRestaurant();
                  }}
                >
                  {busyAction === "submit-restaurant"
                    ? "Enviando registro..."
                    : "Enviar registro a revisión"}
                </button>
              ) : null}
            </div>
          </form>

          <BranchPublicPhoneView
            branchName={activeBranch.name}
            publicPhone={activeBranch.publicPhone}
            membershipRole={activeBranch.membershipRole}
            inputValue={publicPhoneState.inputValue}
            saving={publicPhoneState.saving}
            clearing={publicPhoneState.clearing}
            errorMessage={publicPhoneState.errorMessage}
            successMessage={publicPhoneState.successMessage}
            publicationAuthorized={activeBranchPublicPhoneAuthorized}
            publicationConsent={publicPhoneState.publicationConsent}
            onConsentChange={(checked) => {
              dispatchPublicPhone({ type: "consent_change", checked });
            }}
            onInputChange={(value) => {
              dispatchPublicPhone({ type: "input_change", value });
            }}
            onSubmit={(e) => {
              void handleSavePublicPhone(e);
            }}
            onClear={() => {
              void handleClearPublicPhone();
            }}
          />
        </section>
      ) : null}

      <section className="dg-card" aria-labelledby="restaurant-branch-title">
        <h1 id="restaurant-branch-title" style={{ marginBottom: "8px" }}>
          Mi negocio y sucursal
        </h1>
        <form
          onSubmit={(e) => {
            void handleCreateBranch(e);
          }}
          className="dg-stack"
        >
          <div className="dg-grid-2">
            <label className="dg-field" htmlFor="rest-legal-name">
              <span>Razón social</span>
              <input
                id="rest-legal-name"
                className="dg-input"
                type="text"
                value={legalName}
                onChange={(e) => {
                  setLegalName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-trade-name">
              <span>Nombre comercial</span>
              <input
                id="rest-trade-name"
                className="dg-input"
                type="text"
                value={tradeName}
                onChange={(e) => {
                  setTradeName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-nit">
              <span>NIT</span>
              <input
                id="rest-nit"
                className="dg-input"
                type="text"
                value={nit}
                onChange={(e) => {
                  setNit(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-email">
              <span>Correo del establecimiento</span>
              <input
                id="rest-email"
                className="dg-input"
                type="email"
                value={siteEmail}
                onChange={(e) => {
                  setSiteEmail(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-phone">
              <span>Teléfono E.164</span>
              <input
                id="rest-phone"
                className="dg-input"
                type="text"
                value={sitePhoneE164}
                onChange={(e) => {
                  setSitePhoneE164(e.target.value);
                }}
                placeholder="+573001112233"
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-establishment">
              <span>Establecimiento</span>
              <input
                id="rest-establishment"
                className="dg-input"
                type="text"
                value={establishmentName}
                onChange={(e) => {
                  setEstablishmentName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-branch-name">
              <span>Nombre de la sucursal</span>
              <input
                id="rest-branch-name"
                className="dg-input"
                type="text"
                value={branchName}
                onChange={(e) => {
                  setBranchName(e.target.value);
                }}
                required
              />
            </label>
            <label className="dg-field" htmlFor="rest-address">
              <span>Dirección de la sucursal</span>
              <input
                id="rest-address"
                className="dg-input"
                type="text"
                value={addressLine}
                onChange={(e) => {
                  setAddressLine(e.target.value);
                }}
                required
              />
            </label>
          </div>

          <p className="dg-muted" style={{ margin: 0 }}>
            {branchGeoStatus}
          </p>

          <div className="dg-btn-row">
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              disabled={busyAction === "geo-branch"}
              onClick={() => {
                requestBrowserLocation("branch");
              }}
            >
              {busyAction === "geo-branch" ? "Obteniendo ubicación..." : "Usar mi ubicación"}
            </button>
            <button
              type="submit"
              className="dg-btn"
              disabled={!sessionUser || busyAction === "branch"}
            >
              {busyAction === "branch" ? "Creando sucursal..." : "Crear restaurante y sucursal"}
            </button>
            {activeBranch?.restaurantName ? (
              <span className="dg-pill">Restaurante: {activeBranch.restaurantName}</span>
            ) : null}
            {activeBranch?.name ? (
              <span className="dg-pill">Sucursal: {activeBranch.name}</span>
            ) : null}
          </div>

          <details className="dg-details">
            <summary>Opciones avanzadas (coordenadas de sucursal)</summary>
            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="rest-lng">
                <span>Longitud (solo lectura)</span>
                <input
                  id="rest-lng"
                  className="dg-input"
                  type="text"
                  value={branchLongitude}
                  readOnly
                />
              </label>
              <label className="dg-field" htmlFor="rest-lat">
                <span>Latitud (solo lectura)</span>
                <input
                  id="rest-lat"
                  className="dg-input"
                  type="text"
                  value={branchLatitude}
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

export function RestaurantNuevoDomicilioScreen() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const {
    sessionUser,
    errorMessage,
    busyAction,
    branchId,
    setBranchId,
    branches,
    loadingBranches,
    restaurantNotActive,
    restaurantInactiveMessage,
    foodAmountCop,
    setFoodAmountCop,
    deliveryFeeCop,
    setDeliveryFeeCop,
    paymentMethod,
    setPaymentMethod,
    quoteSummary,
    minimumFeeCop,
    orderId,
    handleQuote,
    handleCreateDraft,
    showGeoConsent,
    setShowGeoConsent,
    geoConsentChecked,
    setGeoConsentChecked,
    geoConsentId,
    geoConsentDoc,
    loadingGeoDoc,
    dropoffGeoStatus,
    handleAllowGeoConsent,
    handleRevokeGeoConsent,
    customerName,
    setCustomerName,
    customerPhone,
    setCustomerPhone,
    dropoffAddress,
    setDropoffAddress,
    dropoffPoint,
    confirmedDropoff,
    branchOrigin,
    quoteDistance,
    updateDropoffPoint,
    confirmDropoffPoint,
    publishMode,
    setPublishMode,
    customerDataDeclared,
    setCustomerDataDeclared,
    contactNotice,
    contactNoticeLoading,
    reloadContactDocuments,
    restaurantTermsDocument,
    restaurantTermsAccepted,
    setRestaurantTermsAccepted,
    courierId,
    setCourierId,
    handlePublish,
    orderView,
    confirmCancelOrderId,
    setConfirmCancelOrderId,
    cancelReason,
    setCancelReason,
    cancelError,
    setCancelError,
    handleCancelOrder,
    republishNotice,
    handleRefreshOrder,
  } = useRestaurantPortal();

  const [pastedPoint, setPastedPoint] = useState("");
  // Traspaso desde la app móvil: ?borrador=<id> preselecciona el borrador una sola vez.
  const [handoffDraftId, setHandoffDraftId] = useState<string | null>(null);
  const handoffApplied = useRef(false);
  useEffect(() => {
    if (handoffApplied.current || !sessionUser) return;
    handoffApplied.current = true;
    const draftId = readDraftHandoff(window.location.search);
    if (draftId === null) return;
    window.history.replaceState(
      window.history.state,
      "",
      withoutDraftHandoff(window.location.href),
    );
    setHandoffDraftId(draftId);
    void handleRefreshOrder(draftId);
  }, [sessionUser, handleRefreshOrder]);
  const handoffReady =
    handoffDraftId !== null && orderView?.id === handoffDraftId && orderView.status === "DRAFT";
  const [pointError, setPointError] = useState("");
  const validPoint = dropoffPoint !== null && isInsideBounds(dropoffPoint);
  const mapCenter = branchOrigin ?? TOCANCIPA_CENTER;
  const selectedBranch = branches.find((b) => b.id === branchId) ?? branches[0];
  const hasNoBranches = !loadingBranches && branches.length === 0 && !branchId;
  const canCancelActiveDraft = Boolean(
    orderId && orderView?.id === orderId && orderView.status === "DRAFT",
  );

  return (
    <div className="dg-stack" data-testid="restaurante-nuevo-domicilio-screen">
      <div className="dg-card">
        <h1 style={{ marginBottom: "10px" }}>Nuevo domicilio</h1>

        {handoffReady ? (
          <div
            role="status"
            className="dg-alert dg-alert--info"
            data-testid="draft-handoff-banner"
            style={{ marginBottom: "16px" }}
          >
            Continúas el borrador guardado en la app. Elige el punto de entrega en el mapa, cotiza y
            publica.
          </div>
        ) : null}

        {republishNotice ? (
          <div
            role="status"
            className="dg-alert dg-alert--info"
            data-testid="republish-prefill-banner"
            style={{ marginBottom: "16px" }}
          >
            {republishNotice}
          </div>
        ) : null}

        {hasNoBranches ? (
          <div
            className="dg-alert dg-alert--info"
            data-testid="restaurante-sin-sucursales"
            style={{ marginBottom: "16px" }}
          >
            <div className="dg-stack" style={{ gap: "10px" }}>
              <div>
                <strong>Aún no tienes ninguna sucursal registrada.</strong>
                <p className="dg-muted" style={{ margin: "4px 0 0" }}>
                  Crea tu negocio y sucursal primero para poder cotizar y publicar domicilios.
                </p>
              </div>
              <div>
                <Link href="/restaurante/negocio" className="dg-btn">
                  Ir a Mi negocio
                </Link>
              </div>
            </div>
          </div>
        ) : null}

        {restaurantNotActive ? (
          <div
            role="alert"
            className="dg-alert dg-alert--info"
            data-testid="restaurante-inactivo-banner"
            style={{ marginBottom: "16px" }}
          >
            {restaurantInactiveMessage ?? RESTAURANT_INACTIVE_MESSAGE}
          </div>
        ) : null}

        {branches.length > 1 ? (
          <div style={{ marginBottom: "16px" }}>
            <label className="dg-field" htmlFor="rest-branch-select">
              <span>Sucursal de recogida</span>
              <select
                id="rest-branch-select"
                className="dg-select"
                data-testid="rest-branch-select"
                value={branchId}
                onChange={(e) => {
                  setBranchId(e.target.value);
                }}
              >
                {branches.map((branch) => (
                  <option key={branch.id} value={branch.id}>
                    {branch.name} — {branch.addressLine}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : selectedBranch ? (
          <div style={{ marginBottom: "12px" }}>
            <span className="dg-pill" data-testid="rest-branch-auto">
              Sucursal: {selectedBranch.name} — {selectedBranch.addressLine}
            </span>
          </div>
        ) : null}

        <div className="dg-stepper" role="group" aria-label="Pasos para crear un domicilio">
          <button
            type="button"
            className={`dg-step-pill ${quoteSummary ? "dg-step-pill--done" : ""}`}
            aria-current={step === 1 ? "step" : undefined}
            data-testid="wizard-step-1"
            onClick={() => {
              setStep(1);
            }}
          >
            1. Cotizar
          </button>
          <button
            type="button"
            className={`dg-step-pill ${orderId ? "dg-step-pill--done" : ""}`}
            aria-current={step === 2 ? "step" : undefined}
            data-testid="wizard-step-2"
            onClick={() => {
              setStep(2);
            }}
          >
            2. Borrador
          </button>
          <button
            type="button"
            className="dg-step-pill"
            aria-current={step === 3 ? "step" : undefined}
            data-testid="wizard-step-3"
            onClick={() => {
              setStep(3);
            }}
          >
            3. Publicar
          </button>
        </div>

        {step === 1 ? (
          <div className="dg-stack" data-testid="wizard-panel-1">
            <h2>Paso 1: Cotizar domicilio</h2>
            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="rest-delivery-fee">
                <span>Valor acordado del domicilio (COP)</span>
                <input
                  id="rest-delivery-fee"
                  className="dg-input"
                  type="number"
                  inputMode="numeric"
                  min={minimumFeeCop ?? 0}
                  step={1}
                  aria-describedby="rest-delivery-fee-help"
                  value={deliveryFeeCop}
                  onChange={(e) => {
                    setDeliveryFeeCop(e.target.value);
                  }}
                  required
                />
                <small
                  id="rest-delivery-fee-help"
                  className="dg-muted"
                  data-testid="delivery-fee-help"
                >
                  {deliveryFeeHint(minimumFeeCop)} {DELIVERY_FEE_MONEY_NOTE}
                </small>
              </label>
            </div>
            <section className="dg-stack" aria-label="Punto de entrega">
              <h3>Mueve el pin hasta la puerta del cliente</h3>
              <DomigooMap
                center={mapCenter}
                zoom={13}
                markers={[]}
                {...(dropoffPoint && validPoint ? { pin: dropoffPoint } : {})}
                interactive
                fallback="external"
                onPinChange={(point) => {
                  setPointError("");
                  updateDropoffPoint(point);
                }}
              />
              <label className="dg-field">
                <span>Pega las coordenadas de Google Maps</span>
                <input
                  className="dg-input"
                  placeholder="4.9701, -73.9180"
                  value={pastedPoint}
                  onChange={(event) => {
                    setPastedPoint(event.target.value);
                    setPointError("");
                    updateDropoffPoint(null);
                  }}
                />
                <small>
                  En Google Maps, mantén presionado el punto y toca las coordenadas para copiarlas.
                </small>
              </label>
              <div className="dg-btn-row">
                <button
                  type="button"
                  className="dg-btn dg-btn--secondary"
                  style={{ minHeight: 44 }}
                  onClick={() => {
                    const point = readDeliveryCoordinates(pastedPoint);
                    if (!point) {
                      setPointError("Pega dos coordenadas: latitud y longitud.");
                      return;
                    }
                    updateDropoffPoint(point);
                    setPointError("");
                  }}
                >
                  Ubicar coordenadas
                </button>
                {validPoint ? (
                  <button
                    type="button"
                    className="dg-btn dg-btn--secondary"
                    style={{ minHeight: 44 }}
                    onKeyDown={(event) => {
                      if (!event.key.startsWith("Arrow")) return;
                      event.preventDefault();
                      const next = nudgeDeliveryPoint(dropoffPoint, event.key);
                      if (next) updateDropoffPoint(next);
                    }}
                  >
                    Ajustar el pin con las flechas
                  </button>
                ) : null}
                <button
                  type="button"
                  className="dg-btn"
                  style={{ minHeight: 44 }}
                  disabled={!validPoint || busyAction === "quote" || !branchId}
                  onClick={() => {
                    void confirmDropoffPoint();
                  }}
                >
                  Confirmar ubicación
                </button>
              </div>
              {pointError ? <p role="alert">{pointError}</p> : null}
              {dropoffPoint && !validPoint ? (
                <p role="alert">Ese punto está fuera de la zona de cobertura.</p>
              ) : null}
              <p role="status">
                {dropoffPoint
                  ? `Latitud/longitud: ${dropoffPoint.lat.toFixed(6)}, ${dropoffPoint.lng.toFixed(6)}.`
                  : ""}
                {confirmedDropoff
                  ? " Punto confirmado ✓"
                  : " Confirma el punto de entrega en el mapa."}
                {quoteDistance !== null
                  ? ` · Distancia a la sucursal: ${(quoteDistance / 1000).toLocaleString("es-CO", { maximumFractionDigits: 1 })} km`
                  : ""}
              </p>
            </section>
            <div className="dg-btn-row">
              <button
                type="button"
                className="dg-btn dg-btn--secondary"
                disabled={!sessionUser || busyAction === "quote" || hasNoBranches}
                onClick={() => {
                  void handleQuote();
                }}
              >
                {busyAction === "quote" ? "Cotizando..." : "Cotizar domicilio"}
              </button>
              <button
                type="button"
                className="dg-btn"
                onClick={() => {
                  setStep(2);
                }}
              >
                Siguiente: Confirmar borrador
              </button>
              {quoteSummary ? <span className="dg-pill">{quoteSummary}</span> : null}
            </div>
          </div>
        ) : null}

        {step === 2 ? (
          <form
            onSubmit={(e) => {
              void handleCreateDraft(e);
            }}
            className="dg-stack"
            data-testid="wizard-panel-2"
          >
            <h2>Paso 2: Confirmar y crear borrador</h2>
            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="rest-payment-method">
                <span>Medio de pago</span>
                <select
                  id="rest-payment-method"
                  className="dg-select"
                  value={paymentMethod}
                  onChange={(e) => {
                    setPaymentMethod(e.target.value as "CASH" | "TRANSFER");
                  }}
                >
                  <option value="CASH">Efectivo</option>
                  <option value="TRANSFER">Transferencia</option>
                </select>
              </label>
              <label className="dg-field" htmlFor="rest-food-amount">
                <span>Valor de la comida (COP)</span>
                <input
                  id="rest-food-amount"
                  className="dg-input"
                  type="number"
                  value={foodAmountCop}
                  onChange={(e) => {
                    setFoodAmountCop(e.target.value);
                  }}
                  required
                />
              </label>
              <label className="dg-field" htmlFor="rest-delivery-fee-step2">
                <span>Valor acordado del domicilio (COP)</span>
                <input
                  id="rest-delivery-fee-step2"
                  className="dg-input"
                  type="number"
                  inputMode="numeric"
                  min={minimumFeeCop ?? 0}
                  step={1}
                  aria-describedby="rest-delivery-fee-step2-help"
                  value={deliveryFeeCop}
                  onChange={(e) => {
                    setDeliveryFeeCop(e.target.value);
                  }}
                  required
                />
                <small
                  id="rest-delivery-fee-step2-help"
                  className="dg-muted"
                  data-testid="delivery-fee-help-step2"
                >
                  {deliveryFeeHint(minimumFeeCop)} {DELIVERY_FEE_MONEY_NOTE}
                </small>
              </label>
            </div>
            <div className="dg-btn-row">
              <button
                type="submit"
                className="dg-btn"
                disabled={
                  !sessionUser || busyAction === "draft" || hasNoBranches || restaurantNotActive
                }
              >
                {busyAction === "draft" ? "Creando borrador..." : "Crear borrador"}
              </button>
              <button
                type="button"
                className="dg-btn dg-btn--secondary"
                onClick={() => {
                  setStep(3);
                }}
              >
                Siguiente: Publicar domicilio
              </button>
              {orderId ? <span className="dg-pill">Borrador listo para publicar</span> : null}
              {canCancelActiveDraft && confirmCancelOrderId !== orderId ? (
                <button
                  type="button"
                  data-testid="cancel-draft-btn"
                  className="dg-btn dg-btn--secondary"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  disabled={!sessionUser || busyAction === "cancel"}
                  onClick={() => {
                    setConfirmCancelOrderId(orderId);
                    setCancelReason("");
                    setCancelError("");
                  }}
                >
                  Cancelar borrador
                </button>
              ) : null}
            </div>
            {canCancelActiveDraft && confirmCancelOrderId === orderId ? (
              <div
                data-testid="cancel-draft-confirm"
                style={{
                  marginTop: "6px",
                  padding: "12px",
                  border: "1px solid var(--dg-border)",
                  borderRadius: "var(--dg-radius-sm)",
                  display: "grid",
                  gap: "8px",
                  minWidth: 0,
                }}
              >
                {cancelError ? (
                  <div role="alert" className="dg-alert dg-alert--error">
                    {cancelError}
                  </div>
                ) : null}
                <label className="dg-field" htmlFor="cancel-draft-reason">
                  <span>Motivo de cancelación</span>
                  <input
                    id="cancel-draft-reason"
                    className="dg-input"
                    type="text"
                    value={cancelReason}
                    maxLength={200}
                    onChange={(e) => {
                      setCancelReason(e.target.value);
                    }}
                    placeholder="Ej: Cliente solicitó cancelar"
                    disabled={busyAction === "cancel"}
                    required
                  />
                </label>
                <div className="dg-btn-row">
                  <button
                    type="button"
                    data-testid="confirm-cancel-draft-btn"
                    className="dg-btn"
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={!sessionUser || busyAction === "cancel" || !cancelReason.trim()}
                    onClick={() => {
                      void handleCancelOrder(orderId);
                    }}
                  >
                    {busyAction === "cancel" ? "Cancelando..." : "Confirmar cancelación"}
                  </button>
                  <button
                    type="button"
                    className="dg-btn dg-btn--secondary"
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={busyAction === "cancel"}
                    onClick={() => {
                      setConfirmCancelOrderId(null);
                      setCancelReason("");
                      setCancelError("");
                    }}
                  >
                    Volver
                  </button>
                </div>
              </div>
            ) : null}
          </form>
        ) : null}

        {step === 3 ? (
          <div className="dg-stack" data-testid="wizard-panel-3">
            <h2>Paso 3: Publicar domicilio</h2>
            <div className="dg-btn-row">
              <button
                type="button"
                data-testid="open-geo-consent"
                className="dg-btn dg-btn--secondary"
                onClick={() => {
                  setShowGeoConsent(true);
                }}
              >
                Usar ubicación para entrega (con consentimiento)
              </button>
              {geoConsentId ? (
                <button
                  type="button"
                  className="dg-btn dg-btn--secondary"
                  onClick={() => {
                    void handleRevokeGeoConsent();
                  }}
                >
                  Revocar geolocalización
                </button>
              ) : null}
            </div>

            {showGeoConsent ? (
              <div
                data-testid="geo-consent-screen"
                className="dg-card"
                style={{ background: "var(--dg-surface-muted)" }}
              >
                <h3>Autorización de geolocalización</h3>
                <p className="dg-muted">
                  Usamos tu ubicación únicamente para ubicar el punto de entrega en Tocancipá.
                  Puedes revocar este permiso en cualquier momento o escribir la dirección
                  manualmente. Consulta la{" "}
                  <Link href="/privacidad" className="dg-inline-link">
                    Política de Privacidad
                  </Link>
                  .
                </p>
                {geoConsentDoc ? (
                  <p
                    className="dg-muted"
                    data-testid="geo-consent-version"
                    style={{ marginTop: 0, marginBottom: "10px" }}
                  >
                    Consentimiento de geolocalización — Versión vigente: {geoConsentDoc.version}
                  </p>
                ) : loadingGeoDoc ? (
                  <p className="dg-muted" style={{ marginTop: 0, marginBottom: "10px" }}>
                    Cargando versión vigente del Consentimiento de geolocalización...
                  </p>
                ) : null}
                {errorMessage ? (
                  <div
                    role="alert"
                    className="dg-alert dg-alert--error"
                    style={{ marginBottom: "12px" }}
                  >
                    {errorMessage}
                  </div>
                ) : null}
                <label className="dg-check-row" style={{ marginBottom: "12px" }}>
                  <input
                    type="checkbox"
                    name="geoConsentChecked"
                    checked={geoConsentChecked}
                    onChange={(e) => {
                      setGeoConsentChecked(e.target.checked);
                    }}
                  />
                  <span>Autorizo el uso de geolocalización para esta entrega.</span>
                </label>
                <div className="dg-btn-row">
                  <button
                    type="button"
                    data-testid="geo-consent-allow"
                    className="dg-btn"
                    disabled={busyAction === "geo-consent" || loadingGeoDoc}
                    onClick={() => {
                      void handleAllowGeoConsent();
                    }}
                  >
                    {busyAction === "geo-consent" ? "Guardando..." : "Permitir"}
                  </button>
                  <button
                    type="button"
                    data-testid="geo-consent-manual"
                    className="dg-btn dg-btn--secondary"
                    onClick={() => {
                      setShowGeoConsent(false);
                    }}
                  >
                    Escribir dirección manualmente
                  </button>
                </div>
              </div>
            ) : null}

            <form
              onSubmit={(e) => {
                void handlePublish(e);
              }}
              className="dg-stack"
            >
              <div className="dg-grid-2">
                <label className="dg-field" htmlFor="rest-publish-mode">
                  <span>Modalidad</span>
                  <select
                    id="rest-publish-mode"
                    className="dg-select"
                    value={publishMode}
                    onChange={(e) => {
                      setCourierId("");
                      setPublishMode(e.target.value as "OPEN" | "DIRECT");
                    }}
                  >
                    <option value="OPEN">Oferta abierta en el radio</option>
                    <option value="DIRECT">Asignación directa</option>
                  </select>
                </label>
                {publishMode === "DIRECT" && branchId ? (
                  <RestaurantCourierPicker
                    key={branchId}
                    branchId={branchId}
                    value={courierId}
                    onChange={setCourierId}
                    onOpen={() => {
                      setCourierId("");
                      setPublishMode("OPEN");
                    }}
                  />
                ) : null}
                <label className="dg-field" htmlFor="rest-customer-name">
                  <span>Nombre del cliente</span>
                  <input
                    id="rest-customer-name"
                    className="dg-input"
                    type="text"
                    value={customerName}
                    onChange={(e) => {
                      setCustomerName(e.target.value);
                    }}
                    required
                  />
                </label>
                <label className="dg-field" htmlFor="rest-customer-phone">
                  <span>Teléfono del cliente (+57...)</span>
                  <input
                    id="rest-customer-phone"
                    className="dg-input"
                    type="text"
                    value={customerPhone}
                    onChange={(e) => {
                      setCustomerPhone(e.target.value);
                    }}
                    required
                  />
                </label>
                <label className="dg-field" htmlFor="rest-dropoff-address">
                  <span>Dirección de entrega</span>
                  <input
                    id="rest-dropoff-address"
                    className="dg-input"
                    type="text"
                    value={dropoffAddress}
                    onChange={(e) => {
                      setDropoffAddress(e.target.value);
                    }}
                    required
                  />
                </label>
              </div>

              <p className="dg-muted" style={{ margin: 0 }}>
                {dropoffGeoStatus}
              </p>

              <p role="status">
                {confirmedDropoff && minimumFeeCop !== null
                  ? "Punto confirmado ✓"
                  : "Confirma el punto de entrega en el mapa y cotiza el domicilio."}
              </p>
              <button
                type="button"
                className="dg-btn dg-btn--secondary"
                style={{ minHeight: 44 }}
                onClick={() => {
                  setStep(1);
                }}
              >
                Revisar punto de entrega
              </button>

              {restaurantTermsDocument ? (
                <section className="dg-stack" aria-label="Términos del restaurante">
                  <strong>
                    Términos del restaurante · versión {restaurantTermsDocument.version}
                  </strong>
                  <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>
                    {restaurantTermsDocument.content}
                  </pre>
                  <label className="dg-check-row dg-check-row--touch">
                    <input
                      type="checkbox"
                      checked={restaurantTermsAccepted}
                      onChange={(e) => {
                        setRestaurantTermsAccepted(e.target.checked);
                      }}
                    />
                    <span>Acepto esta versión de los términos para restaurantes.</span>
                  </label>
                </section>
              ) : null}

              <div className="dg-check-group" data-testid="customer-data-declaration">
                {contactNotice ? (
                  <section className="dg-stack" aria-label="Autorización de contacto por pedido">
                    <strong>Autorización de contacto · versión {contactNotice.version}</strong>
                    <p>
                      Antes de subir los datos de este pedido, comparte el texto con el cliente por
                      WhatsApp y conserva su respuesta afirmativa con la referencia a este domicilio
                      y esta versión. DOMIGOO no envía el mensaje ni registra una aceptación directa
                      del cliente.
                    </p>
                    <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", margin: 0 }}>
                      {contactNotice.content}
                    </pre>
                  </section>
                ) : (
                  <p role="status">
                    {contactNoticeLoading
                      ? "Consultando el aviso vigente..."
                      : "No se encontró un aviso vigente. No se puede publicar el domicilio."}
                  </p>
                )}
                <button
                  type="button"
                  className="dg-btn dg-btn--secondary"
                  disabled={contactNoticeLoading}
                  onClick={() => void reloadContactDocuments()}
                >
                  Volver a cargar los textos
                </button>
                <label className="dg-check-row dg-check-row--touch">
                  <input
                    type="checkbox"
                    name="customerDataDeclaration"
                    disabled={!contactNotice || contactNoticeLoading}
                    data-testid="customer-data-declaration-checkbox"
                    checked={customerDataDeclared}
                    onChange={(e) => {
                      setCustomerDataDeclared(e.target.checked);
                    }}
                  />
                  <span>{CUSTOMER_DATA_DECLARATION_LABEL}</span>
                </label>
              </div>

              {publishMode === "OPEN" ? (
                <p
                  className="dg-muted"
                  data-testid="open-publish-help"
                  style={{ margin: 0, overflowWrap: "anywhere" }}
                >
                  {PUBLISH_OPEN_HELP_TEXT}
                </p>
              ) : null}

              <div className="dg-btn-row">
                <button
                  type="submit"
                  className="dg-btn"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  disabled={
                    !sessionUser ||
                    !orderId ||
                    busyAction === "publish" ||
                    !contactNotice ||
                    contactNoticeLoading ||
                    !customerDataDeclared ||
                    restaurantNotActive ||
                    confirmedDropoff === null ||
                    minimumFeeCop === null ||
                    (publishMode === "DIRECT" && !courierId)
                  }
                >
                  {busyAction === "publish" ? "Publicando..." : "Publicar domicilio"}
                </button>
              </div>
            </form>
          </div>
        ) : null}
      </div>
    </div>
  );
}

export function RestaurantPedidosScreen() {
  const {
    sessionUser,
    busyAction,
    orderId,
    activeOrderReferenceCode,
    myOrders,
    loadingOrders,
    loadMyOrders,
    lastOrdersUpdatedAt,
    pollingHasError,
    changedOrderIds,
    orderStatusAnnouncement,
    orderView,
    events,
    trackingOrderId,
    trackingUrl,
    trackingExpiresAt,
    trackingWhatsAppUrl,
    handleRefreshOrder,
    handleCreateTrackingLink,
    handleRevokeTrackingLink,
    confirmCancelOrderId,
    setConfirmCancelOrderId,
    cancelReason,
    setCancelReason,
    cancelError,
    setCancelError,
    handleCancelOrder,
    handleRepublishOrder,
  } = useRestaurantPortal();

  const trackingLinkRef = useRef<HTMLAnchorElement | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<string>("");
  const [confirmRevokeTracking, setConfirmRevokeTracking] = useState<boolean>(false);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const hasWaveTimer = hasActiveWaveCountdown(myOrders, orderView);

  useEffect(() => {
    setCopyFeedback("");
    setConfirmRevokeTracking(false);
  }, [trackingUrl]);

  useEffect(() => {
    if (lastOrdersUpdatedAt === null && trackingExpiresAt === null && !hasWaveTimer) {
      return;
    }
    setNowMs(Date.now());
    const interval = setInterval(() => {
      setNowMs(Date.now());
    }, 1000);
    return () => {
      clearInterval(interval);
    };
  }, [lastOrdersUpdatedAt, trackingExpiresAt, hasWaveTimer]);

  const updatedAgoLabel = formatUpdatedAgoLabel(lastOrdersUpdatedAt, nowMs);
  const trackingExpiration = formatTrackingExpiration(trackingExpiresAt, nowMs);
  const detailSearch =
    orderView?.status === "SEEKING_COURIER" ? readOrderSearchStatus(orderView.search) : null;
  const detailWaveDisplay = detailSearch ? buildWaveSearchDisplay(detailSearch, nowMs) : null;

  async function handleCopyTrackingUrl() {
    if (!trackingUrl) return;
    try {
      const clipboard =
        typeof navigator !== "undefined"
          ? (navigator as { clipboard?: { writeText?: (text: string) => Promise<void> } }).clipboard
          : undefined;
      if (typeof clipboard?.writeText === "function") {
        await clipboard.writeText(trackingUrl);
        setCopyFeedback("Enlace copiado al portapapeles.");
        return;
      }
    } catch {
      // Respaldo: seleccionar el texto del enlace para que el restaurante lo copie a mano.
    }
    const linkEl = trackingLinkRef.current;
    if (linkEl && typeof window !== "undefined" && typeof document !== "undefined") {
      const selection = window.getSelection();
      if (selection) {
        const range = document.createRange();
        range.selectNodeContents(linkEl);
        selection.removeAllRanges();
        selection.addRange(range);
      }
      linkEl.focus();
    }
    setCopyFeedback(
      "No se pudo copiar automáticamente. Seleccionamos el enlace para que lo copies manualmente.",
    );
  }

  return (
    <div className="dg-stack" data-testid="restaurante-pedidos-screen">
      <div
        aria-live="polite"
        aria-atomic="true"
        data-testid="orders-status-live-region"
        style={{
          position: "absolute",
          width: "1px",
          height: "1px",
          padding: 0,
          margin: "-1px",
          overflow: "hidden",
          clip: "rect(0, 0, 0, 0)",
          whiteSpace: "nowrap",
          border: 0,
        }}
      >
        {orderStatusAnnouncement}
      </div>

      <section className="dg-card" aria-labelledby="restaurant-tracking-title">
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "12px",
            marginBottom: "10px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "grid", gap: "4px", minWidth: 0 }}>
            <h1 id="restaurant-tracking-title" style={{ margin: 0 }}>
              Pedidos activos y seguimiento
            </h1>
            {updatedAgoLabel ? (
              <span
                className="dg-muted"
                data-testid="orders-updated-ago"
                style={{ fontSize: "0.875rem" }}
              >
                {updatedAgoLabel}
              </span>
            ) : null}
          </div>
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            style={{ minHeight: "44px", minWidth: "44px" }}
            disabled={!sessionUser || loadingOrders}
            onClick={() => {
              void loadMyOrders();
            }}
          >
            {loadingOrders ? "Actualizando..." : "Actualizar pedidos"}
          </button>
        </div>

        {pollingHasError ? (
          <p
            aria-live="polite"
            data-testid="orders-polling-error"
            className="dg-muted"
            style={{
              margin: "0 0 12px",
              fontSize: "0.875rem",
              padding: "8px 10px",
              borderRadius: "var(--dg-radius-sm)",
              border: "1px solid var(--dg-border)",
              background: "var(--dg-surface-muted)",
            }}
          >
            {RESTAURANT_POLL_ERROR_MESSAGE}
          </p>
        ) : null}

        {myOrders.length === 0 ? (
          <p className="dg-muted" style={{ marginBottom: "12px" }}>
            {loadingOrders
              ? "Cargando pedidos..."
              : "Aún no tienes pedidos registrados. Crea uno en Nuevo domicilio."}
          </p>
        ) : (
          <div
            className="dg-stack"
            style={{ marginBottom: "14px" }}
            data-testid="restaurant-orders-list"
          >
            {myOrders.map((item) => {
              const isSelected = item.id === orderId;
              const hasNewStatus = changedOrderIds.has(item.id);
              const isCancellable = RESTAURANT_CANCELLABLE_STATUSES.has(item.status);
              const isConfirmingCancel = confirmCancelOrderId === item.id;
              const isExpired = item.status === "EXPIRED";
              const isCourierUnavailable = isCourierUnavailableCancellation(item);
              const canRepublish = isExpired || isCourierUnavailable;
              const itemSearch =
                item.status === "SEEKING_COURIER"
                  ? (readOrderSearchStatus(item.search) ??
                    (orderView?.id === item.id ? readOrderSearchStatus(orderView.search) : null))
                  : null;
              const waveDisplay = itemSearch ? buildWaveSearchDisplay(itemSearch, nowMs) : null;
              return (
                <article
                  key={item.id}
                  data-testid={`restaurant-order-card-${item.id}`}
                  className="dg-card"
                  style={{
                    margin: 0,
                    padding: "14px",
                    borderColor: hasNewStatus
                      ? "var(--domigoo-turquoise, #0f766e)"
                      : isSelected
                        ? "var(--dg-accent, #0f766e)"
                        : undefined,
                    boxShadow: hasNewStatus ? "0 0 0 2px rgba(121, 213, 208, 0.35)" : undefined,
                  }}
                >
                  <div
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                      flexWrap: "wrap",
                      marginBottom: "6px",
                    }}
                  >
                    <strong style={{ overflowWrap: "anywhere" }}>
                      Pedido #{item.referenceCode} · {item.branchName}
                    </strong>
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: "6px",
                        flexWrap: "wrap",
                      }}
                    >
                      {hasNewStatus ? (
                        <span
                          className="dg-badge"
                          data-testid={`order-new-status-badge-${item.id}`}
                        >
                          Nuevo estado
                        </span>
                      ) : null}
                      {!isCourierUnavailable ? (
                        <span className="dg-pill">{orderStatusLabel(item.status)}</span>
                      ) : null}
                    </div>
                  </div>
                  <p className="dg-muted" style={{ margin: "0 0 8px", overflowWrap: "anywhere" }}>
                    {item.customerName ? `Cliente: ${item.customerName} · ` : ""}
                    {item.dropoffAddress ? `Destino: ${item.dropoffAddress} · ` : ""}
                    Domicilio: ${item.deliveryFeeCop.toLocaleString("es-CO")} COP
                    {item.courier
                      ? ` · Domiciliario: ${item.courier.displayName} · ${courierVehicleTypeLabel(item.courier.vehicleType)}`
                      : ""}
                    {item.pickupPin ? ` · PIN recogida: ${item.pickupPin}` : ""}
                  </p>
                  {waveDisplay ? (
                    <div
                      data-testid={`order-search-panel-${item.id}`}
                      style={{
                        margin: "0 0 10px",
                        padding: "10px 12px",
                        borderRadius: "var(--dg-radius-sm)",
                        border: "1px solid var(--domigoo-turquoise, #0f766e)",
                        background: "var(--dg-surface-muted)",
                        display: "grid",
                        gap: "6px",
                        minWidth: 0,
                      }}
                    >
                      <p
                        data-testid={`order-search-summary-${item.id}`}
                        style={{
                          margin: 0,
                          fontWeight: 600,
                          overflowWrap: "anywhere",
                        }}
                      >
                        {waveDisplay.headline}
                      </p>
                      <p
                        data-testid={`order-search-offers-${item.id}`}
                        className="dg-muted"
                        style={{ margin: 0, overflowWrap: "anywhere" }}
                      >
                        {waveDisplay.offersLine}
                      </p>
                    </div>
                  ) : null}
                  {isExpired ? (
                    <div
                      data-testid={`order-expired-notice-${item.id}`}
                      className="dg-alert dg-alert--info"
                      style={{ margin: "0 0 10px", fontWeight: 600 }}
                    >
                      {EXPIRED_ORDER_NOTICE}
                    </div>
                  ) : null}
                  {isCourierUnavailable ? (
                    <div
                      data-testid={`order-courier-unavailable-notice-${item.id}`}
                      className="dg-alert dg-alert--info"
                      style={{ margin: "0 0 10px", fontWeight: 600, overflowWrap: "anywhere" }}
                    >
                      {COURIER_UNAVAILABLE_CANCEL_NOTICE}
                    </div>
                  ) : null}
                  <div className="dg-btn-row">
                    {canRepublish ? (
                      <button
                        type="button"
                        data-testid={`republish-order-btn-${item.id}`}
                        className="dg-btn"
                        style={{ minHeight: "44px", minWidth: "44px" }}
                        disabled={!sessionUser || busyAction === "republish"}
                        onClick={() => {
                          void handleRepublishOrder(item);
                        }}
                      >
                        {busyAction === "republish" ? "Cargando datos..." : "Publicar de nuevo"}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      className="dg-btn dg-btn--secondary"
                      style={{ minHeight: "44px", minWidth: "44px" }}
                      disabled={!sessionUser || busyAction === "refresh"}
                      onClick={() => {
                        void handleRefreshOrder(item.id);
                      }}
                    >
                      Consultar estado y eventos
                    </button>
                    {!canRepublish ? (
                      <button
                        type="button"
                        className="dg-btn"
                        style={{ minHeight: "44px", minWidth: "44px" }}
                        disabled={!sessionUser || busyAction === "tracking"}
                        onClick={() => {
                          void handleCreateTrackingLink(item.id);
                        }}
                      >
                        Generar enlace público
                      </button>
                    ) : null}
                    {isCancellable && !isConfirmingCancel ? (
                      <button
                        type="button"
                        data-testid={`cancel-order-btn-${item.id}`}
                        className="dg-btn dg-btn--secondary"
                        style={{ minHeight: "44px", minWidth: "44px" }}
                        disabled={!sessionUser || busyAction === "cancel"}
                        onClick={() => {
                          setConfirmCancelOrderId(item.id);
                          setCancelReason("");
                          setCancelError("");
                        }}
                      >
                        Cancelar pedido
                      </button>
                    ) : null}
                  </div>
                  {isCancellable && isConfirmingCancel ? (
                    <div
                      data-testid={`cancel-confirm-${item.id}`}
                      style={{
                        marginTop: "10px",
                        padding: "12px",
                        border: "1px solid var(--dg-border)",
                        borderRadius: "var(--dg-radius-sm)",
                        display: "grid",
                        gap: "8px",
                        minWidth: 0,
                      }}
                    >
                      {cancelError ? (
                        <div role="alert" className="dg-alert dg-alert--error">
                          {cancelError}
                        </div>
                      ) : null}
                      <label className="dg-field" htmlFor={`cancel-reason-${item.id}`}>
                        <span>Motivo de cancelación</span>
                        <input
                          id={`cancel-reason-${item.id}`}
                          className="dg-input"
                          type="text"
                          value={cancelReason}
                          maxLength={200}
                          onChange={(e) => {
                            setCancelReason(e.target.value);
                          }}
                          placeholder="Ej: Cliente solicitó cancelar"
                          disabled={busyAction === "cancel"}
                          required
                        />
                      </label>
                      <div className="dg-btn-row">
                        <button
                          type="button"
                          data-testid={`confirm-cancel-btn-${item.id}`}
                          className="dg-btn"
                          style={{ minHeight: "44px", minWidth: "44px" }}
                          disabled={!sessionUser || busyAction === "cancel" || !cancelReason.trim()}
                          onClick={() => {
                            void handleCancelOrder(item.id);
                          }}
                        >
                          {busyAction === "cancel" ? "Cancelando..." : "Confirmar cancelación"}
                        </button>
                        <button
                          type="button"
                          className="dg-btn dg-btn--secondary"
                          style={{ minHeight: "44px", minWidth: "44px" }}
                          disabled={busyAction === "cancel"}
                          onClick={() => {
                            setConfirmCancelOrderId(null);
                            setCancelReason("");
                            setCancelError("");
                          }}
                        >
                          Volver
                        </button>
                      </div>
                    </div>
                  ) : null}
                </article>
              );
            })}
          </div>
        )}

        {orderView ? <RestaurantOrderEta orderId={orderView.id} status={orderView.status} /> : null}

        {orderView ? (
          <div
            className={
              isCourierUnavailableCancellation(orderView)
                ? "dg-alert dg-alert--info"
                : "dg-alert dg-alert--success"
            }
            data-testid="order-detail-banner"
          >
            {activeOrderReferenceCode ? (
              <>
                Pedido <strong>#{activeOrderReferenceCode}</strong>
                {!isCourierUnavailableCancellation(orderView) ? " · " : ""}
              </>
            ) : !isCourierUnavailableCancellation(orderView) ? (
              "Pedido · "
            ) : (
              "Pedido"
            )}
            {!isCourierUnavailableCancellation(orderView) ? (
              <>
                Estado: <strong>{orderStatusLabel(orderView.status)}</strong>
              </>
            ) : null}
            {orderView.courier
              ? ` · Domiciliario: ${orderView.courier.displayName} · ${courierVehicleTypeLabel(orderView.courier.vehicleType)}`
              : ""}
            {orderView.pickupPin ? ` · PIN recogida: ${orderView.pickupPin}` : ""}
            {typeof orderView.deliveryFeeCop === "number" &&
            typeof orderView.minimumDeliveryFeeCop === "number" ? (
              <span data-testid="order-delivery-fee-record">
                {" "}
                · Valor acordado del domicilio: {formatCop(orderView.deliveryFeeCop)} (mínimo
                publicado: {formatCop(orderView.minimumDeliveryFeeCop)}
                {orderView.deliveryFeeSetAt
                  ? `, registrado el ${formatBogotaDateTime(orderView.deliveryFeeSetAt)}`
                  : ""}
                )
              </span>
            ) : null}
            {detailWaveDisplay ? (
              <p
                data-testid="order-detail-search-summary"
                style={{ margin: "6px 0 0", overflowWrap: "anywhere" }}
              >
                {detailWaveDisplay.headline} — {detailWaveDisplay.offersLine}
              </p>
            ) : null}
            {orderView.status === "EXPIRED" ? (
              <p style={{ margin: "6px 0 0", fontWeight: 600 }}>{EXPIRED_ORDER_NOTICE}</p>
            ) : null}
            {isCourierUnavailableCancellation(orderView) ? (
              <div style={{ marginTop: "8px", display: "grid", gap: "8px" }}>
                <p
                  data-testid="order-detail-courier-unavailable-notice"
                  style={{ margin: 0, fontWeight: 600, overflowWrap: "anywhere" }}
                >
                  {COURIER_UNAVAILABLE_CANCEL_NOTICE}
                </p>
                <div>
                  <button
                    type="button"
                    data-testid="order-detail-republish-btn"
                    className="dg-btn"
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={!sessionUser || busyAction === "republish"}
                    onClick={() => {
                      const summaryMatch = myOrders.find((item) => item.id === orderView.id);
                      const fallbackSummary: RestaurantOrderSummary = summaryMatch ?? {
                        id: orderView.id,
                        referenceCode: orderView.referenceCode ?? activeOrderReferenceCode ?? "",
                        status: orderView.status,
                        branchName: "",
                        foodAmountCop: orderView.foodAmountCop ?? 0,
                        deliveryFeeCop: orderView.deliveryFeeCop ?? 0,
                        paymentMethod: orderView.paymentMethod ?? null,
                        customerName: orderView.customerName ?? null,
                        dropoffAddress: orderView.dropoffAddress ?? null,
                        createdAt: "",
                      };
                      void handleRepublishOrder(fallbackSummary);
                    }}
                  >
                    {busyAction === "republish" ? "Cargando datos..." : "Publicar de nuevo"}
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
        {trackingUrl ? (
          <div
            data-testid="restaurant-tracking-share"
            style={{
              marginTop: "12px",
              padding: "12px",
              border: "1px solid var(--dg-border)",
              borderRadius: "var(--dg-radius-sm)",
              display: "grid",
              gap: "10px",
              minWidth: 0,
            }}
          >
            <p style={{ margin: 0, overflowWrap: "anywhere", wordBreak: "break-word" }}>
              Enlace para el cliente:{" "}
              <a
                ref={trackingLinkRef}
                href={trackingUrl}
                data-testid="restaurant-tracking-url"
                className="dg-inline-link"
                style={{ overflowWrap: "anywhere", wordBreak: "break-word" }}
              >
                {trackingUrl}
              </a>
            </p>
            {trackingExpiration ? (
              <p
                data-testid="tracking-expiration-label"
                className={trackingExpiration.expired ? "dg-alert dg-alert--info" : "dg-muted"}
                style={{ margin: 0, fontSize: "0.9rem" }}
              >
                {trackingExpiration.label}
              </p>
            ) : null}
            <div className="dg-btn-row">
              <button
                type="button"
                data-testid="copy-tracking-link-btn"
                className="dg-btn dg-btn--secondary"
                style={{ minHeight: "44px", minWidth: "44px" }}
                onClick={() => {
                  void handleCopyTrackingUrl();
                }}
              >
                Copiar enlace
              </button>
              <a
                href={trackingWhatsAppUrl}
                target="_blank"
                rel="noopener noreferrer"
                data-testid="whatsapp-tracking-link-btn"
                className="dg-btn dg-btn--accent"
                style={{ minHeight: "44px", minWidth: "44px" }}
              >
                Enviar por WhatsApp
              </a>
              {trackingExpiration?.expired ? (
                <button
                  type="button"
                  data-testid="regenerate-tracking-link-btn"
                  className="dg-btn"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  disabled={!sessionUser || busyAction === "tracking"}
                  onClick={() => {
                    void handleCreateTrackingLink(trackingOrderId || orderId);
                  }}
                >
                  {busyAction === "tracking" ? "Generando..." : "Generar enlace nuevo"}
                </button>
              ) : null}
              {!confirmRevokeTracking ? (
                <button
                  type="button"
                  data-testid="revoke-tracking-link-btn"
                  className="dg-btn dg-btn--danger"
                  style={{ minHeight: "44px", minWidth: "44px" }}
                  disabled={!sessionUser || busyAction === "revoke-tracking"}
                  onClick={() => {
                    setConfirmRevokeTracking(true);
                  }}
                >
                  Revocar enlace
                </button>
              ) : null}
            </div>
            {confirmRevokeTracking ? (
              <div
                data-testid="revoke-tracking-confirm"
                style={{
                  padding: "10px 12px",
                  border: "1px solid rgba(185, 28, 28, 0.35)",
                  borderRadius: "var(--dg-radius-sm)",
                  display: "grid",
                  gap: "8px",
                  minWidth: 0,
                }}
              >
                <p style={{ margin: 0, fontWeight: 600 }}>{TRACKING_REVOKE_CONFIRM_MESSAGE}</p>
                <div className="dg-btn-row">
                  <button
                    type="button"
                    data-testid="confirm-revoke-tracking-btn"
                    className="dg-btn dg-btn--danger"
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={!sessionUser || busyAction === "revoke-tracking"}
                    onClick={() => {
                      void handleRevokeTrackingLink(trackingOrderId || orderId).then((ok) => {
                        if (ok) {
                          setConfirmRevokeTracking(false);
                        }
                      });
                    }}
                  >
                    {busyAction === "revoke-tracking" ? "Revocando..." : "Confirmar revocación"}
                  </button>
                  <button
                    type="button"
                    data-testid="cancel-revoke-tracking-btn"
                    className="dg-btn dg-btn--secondary"
                    style={{ minHeight: "44px", minWidth: "44px" }}
                    disabled={busyAction === "revoke-tracking"}
                    onClick={() => {
                      setConfirmRevokeTracking(false);
                    }}
                  >
                    Cancelar
                  </button>
                </div>
              </div>
            ) : null}
            {copyFeedback ? (
              <p
                role="status"
                aria-live="polite"
                data-testid="tracking-copy-feedback"
                className="dg-muted"
                style={{ margin: 0 }}
              >
                {copyFeedback}
              </p>
            ) : null}
          </div>
        ) : null}
        {events.length > 0 ? (
          <ul style={{ margin: "8px 0 0", paddingLeft: "20px" }}>
            {events.map((ev) => (
              <li key={ev.id}>
                {ev.fromStatus ? orderStatusLabel(ev.fromStatus) : "Inicio"} →{" "}
                <strong>{orderStatusLabel(ev.toStatus)}</strong> (
                {formatBogotaDateTime(ev.createdAt)})
              </li>
            ))}
          </ul>
        ) : null}
      </section>

      <section className="dg-card" aria-labelledby="restaurant-soon-title">
        <h2 id="restaurant-soon-title">Funciones en camino</h2>
        <div className="dg-alert dg-alert--soon" style={{ marginBottom: 0 }}>
          <strong>Próximamente:</strong> Filtros avanzados e historial exportable de pedidos del
          restaurante.
        </div>
      </section>
    </div>
  );
}

export function RestaurantCuentaScreen() {
  const { sessionUser, geoConsentId, handleRevokeGeoConsent, handleLogout, loggingOut } =
    useRestaurantPortal();

  return (
    <div className="dg-stack" data-testid="restaurante-cuenta-screen">
      <section className="dg-card" aria-labelledby="restaurant-account-title">
        <h1 id="restaurant-account-title" style={{ marginBottom: "6px" }}>
          Mi cuenta de restaurante
        </h1>
        <p className="dg-muted">
          Sesión activa: <strong>{sessionUser?.email ?? sessionUser?.phoneE164}</strong> (Estado:{" "}
          {sessionUser?.status ?? "ACTIVE"}).
        </p>

        <div className="dg-btn-row" style={{ marginTop: "12px" }}>
          {geoConsentId ? (
            <button
              type="button"
              className="dg-btn dg-btn--secondary"
              onClick={() => {
                void handleRevokeGeoConsent();
              }}
            >
              Revocar geolocalización
            </button>
          ) : null}
          <Link href="/legal/restaurantes" className="dg-btn dg-btn--secondary">
            Términos Restaurantes
          </Link>
          <Link href="/privacidad" className="dg-btn dg-btn--secondary">
            Política de Privacidad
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
        aria-labelledby="restaurant-change-password-title"
        data-testid="voluntary-change-password-section"
      >
        <div>
          <h2 id="restaurant-change-password-title" style={{ margin: "0 0 6px" }}>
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
