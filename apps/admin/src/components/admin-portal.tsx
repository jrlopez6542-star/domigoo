"use client";

import { useEffect, useState, type FormEvent } from "react";
import {
  BarChart3,
  CreditCard,
  FileCheck2,
  KeyRound,
  Lock,
  LogIn,
  Scale,
  ShieldCheck,
  Store,
} from "lucide-react";
import {
  ADMIN_SECTION_META,
  adminRoleLabel,
  canAccessSection,
  canCancelAdminOrders,
  canLoadAdminStats,
  canManageAdminAccounts,
  canManageAdminRestaurants,
  dsrActionLabel,
  dsrStatusLabel,
  dsrTypeLabel,
  formatAdminApiError,
  getAdminSectionsForRole,
  getInitialSectionForRole,
  parseAdminRole,
  type AdminRole,
  type AdminSectionId,
  type DataSubjectRequestAction,
} from "@/lib/admin-roles";
import {
  ADMIN_ORDER_CANCEL_REASON_MAX,
  ADMIN_PASSWORD_RESET_REASON_MAX,
  ADMIN_PASSWORD_RESET_REASON_MIN,
  ADMIN_RESTAURANT_RETURN_REASON_MAX,
  ADMIN_RESTAURANT_RETURN_REASON_MIN,
  CHANGE_PASSWORD_MAX_LENGTH,
  CHANGE_PASSWORD_MIN_LENGTH,
  PASSWORD_CHANGE_REQUIRED_CODE,
  TEMP_PASSWORD_NOTICE,
  adminRestaurantStatusLabel,
  buildAdminCancelOrderPayload,
  buildAdminLoginPayload,
  buildAdminResetPasswordPayload,
  buildAdminReturnRestaurantPayload,
  buildVerificationDecisionPayload,
  formatAdminSessionLabel,
  formatBogotaDateTime,
  formatRelativeAgeEs,
  formatVerificationLastDecisionReason,
  isAdminCancellableOrderStatus,
  mergeUniqueAdminRestaurants,
  normalizeAdminOrderId,
  validateAdminChangePasswordFields,
  type AdminRestaurantItem,
  type AdminRestaurantStatusFilter,
  type AdminSessionIdentity,
  type VerificationCaseLastDecision,
  type VerificationOutcome,
  verificationCaseStatusLabel,
  verificationOutcomeActionLabel,
  verificationOutcomeLabel,
} from "@/lib/contracts";
import { orderStatusLabel } from "@/lib/order-status";
import { AdminLegalCatalog } from "./admin-legal-catalog";
import { AdminSystemStatus } from "./admin-system-status";

const ADMIN_PASSWORD_CHANGE_REQUIRED_EVENT = "domigoo:admin-password-change-required";

type VerificationCase = {
  id: string;
  courierId: string;
  status: string;
  courierName?: string;
  submittedAt?: string | null;
  lastDecision?: VerificationCaseLastDecision | null;
};

type AdminStats = {
  ordersByStatus: Record<string, number>;
  eligibleCouriers: number;
  medianAcceptSeconds: number | null;
  openIncidents: number;
};

type AdminOrderLookup = {
  id: string;
  referenceCode: string;
  status: string;
};

type DataSubjectRequestItem = {
  id: string;
  type: string;
  status: string;
  note: string | null;
  openedAt: string;
  closedAt: string | null;
};

type AdminRestaurantsPageResponse = {
  restaurants?: AdminRestaurantItem[];
  nextCursor?: string | null;
};

async function callProxy<T>(path: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/proxy/${path}`, {
    method,
    headers: {
      "content-type": "application/json",
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text) as unknown;
    } catch {
      parsed = { message: text };
    }
  }
  if (!res.ok) {
    const code =
      typeof parsed === "object" &&
      parsed !== null &&
      "code" in parsed &&
      typeof (parsed as { code?: unknown }).code === "string"
        ? (parsed as { code: string }).code
        : undefined;
    if (
      res.status === 403 &&
      code === PASSWORD_CHANGE_REQUIRED_CODE &&
      typeof window !== "undefined"
    ) {
      window.dispatchEvent(new CustomEvent(ADMIN_PASSWORD_CHANGE_REQUIRED_EVENT));
    }
    throw new Error(formatAdminApiError(res.status, parsed));
  }
  return parsed as T;
}

function sectionIcon(section: AdminSectionId) {
  switch (section) {
    case "stats":
      return <BarChart3 size={18} aria-hidden="true" />;
    case "restaurants":
      return <Store size={18} aria-hidden="true" />;
    case "verification":
      return <FileCheck2 size={18} aria-hidden="true" />;
    case "subscriptions":
      return <CreditCard size={18} aria-hidden="true" />;
    case "privacy":
      return <Lock size={18} aria-hidden="true" />;
    case "system":
      return <BarChart3 size={18} aria-hidden="true" />;
    case "legal":
      return <Scale size={18} aria-hidden="true" />;
    case "accounts":
      return <KeyRound size={18} aria-hidden="true" />;
  }
}

export function AdminPortal({
  appName,
  hasSessionCookie = false,
}: {
  appName: string;
  hasSessionCookie?: boolean;
}) {
  const [statusMessage, setStatusMessage] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [checkingSession, setCheckingSession] = useState(hasSessionCookie);
  const [loadingAction, setLoadingAction] = useState<string | null>(null);

  // 1. Login admin (correo o teléfono E.164) y rol resuelto vía GET /v1/admin/me
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [adminUserId, setAdminUserId] = useState<string | null>(null);
  const [adminRole, setAdminRole] = useState<AdminRole | null>(null);
  const [adminSessionLabel, setAdminSessionLabel] = useState<string | null>(null);
  const [activeSection, setActiveSection] = useState<AdminSectionId | null>(null);

  // 2. Verificación (SUPERADMIN, REVIEWER)
  const [cases, setCases] = useState<VerificationCase[]>([]);
  const [caseId, setCaseId] = useState("");
  const [outcome, setOutcome] = useState<VerificationOutcome>("APPROVED");
  const [reasonCode, setReasonCode] = useState("DOCS_VERIFIED");
  const [comment, setComment] = useState("");

  // 3. Reconocimiento de declaración de suscripción (SUPERADMIN, OPERATIONS, REVIEWER)
  const [declarationId, setDeclarationId] = useState("");
  const [ackReference, setAckReference] = useState("");

  // 4. Estadísticas (SUPERADMIN, OPERATIONS)
  const [stats, setStats] = useState<AdminStats | null>(null);

  // 4a. Bandeja de revisión de restaurantes (SUPERADMIN, OPERATIONS)
  const [restaurants, setRestaurants] = useState<AdminRestaurantItem[]>([]);
  const [restaurantStatusFilter, setRestaurantStatusFilter] =
    useState<AdminRestaurantStatusFilter>("PENDING_REVIEW");
  const [restaurantsLoaded, setRestaurantsLoaded] = useState(false);
  const [restaurantsNextCursor, setRestaurantsNextCursor] = useState<string | null>(null);
  const [confirmActivateRestaurant, setConfirmActivateRestaurant] =
    useState<AdminRestaurantItem | null>(null);
  const [returningRestaurant, setReturningRestaurant] = useState<AdminRestaurantItem | null>(null);
  const [returnReason, setReturnReason] = useState("");
  const [returnError, setReturnError] = useState("");

  // 4b. Cancelación administrativa de pedidos (SUPERADMIN, OPERATIONS)
  const [cancelOrderId, setCancelOrderId] = useState("");
  const [cancelOrder, setCancelOrder] = useState<AdminOrderLookup | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  // 5. Privacidad / Habeas data (SUPERADMIN, SECURITY)
  const [dsrList, setDsrList] = useState<DataSubjectRequestItem[]>([]);
  const [dsrId, setDsrId] = useState("");
  const [dsrAction, setDsrAction] = useState<DataSubjectRequestAction>("COMPLETE");

  // 6. Contraseña propia obligatoria o voluntaria + Cuentas (SUPERADMIN, ORDEN 055)
  const [mustChangePassword, setMustChangePassword] = useState(false);
  const [showVoluntaryPasswordChange, setShowVoluntaryPasswordChange] = useState(false);
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [changePasswordError, setChangePasswordError] = useState("");
  const [changePasswordSuccess, setChangePasswordSuccess] = useState("");

  const [resetIdentifier, setResetIdentifier] = useState("");
  const [resetReason, setResetReason] = useState("");
  const [resetError, setResetError] = useState("");
  const [temporaryPassword, setTemporaryPassword] = useState<string | null>(null);
  const [tempPasswordCopied, setTempPasswordCopied] = useState(false);

  const isAuthenticatedAdmin = adminUserId !== null && adminRole !== null && !mustChangePassword;
  const allowedSections = isAuthenticatedAdmin ? getAdminSectionsForRole(adminRole) : [];

  function resetPasswordFormsState() {
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setShowCurrentPassword(false);
    setShowNewPassword(false);
    setShowConfirmPassword(false);
    setChangePasswordError("");
    setChangePasswordSuccess("");
    setShowVoluntaryPasswordChange(false);
    setResetIdentifier("");
    setResetReason("");
    setResetError("");
    setTemporaryPassword(null);
    setTempPasswordCopied(false);
  }

  function resetRestaurantInboxState() {
    setRestaurants([]);
    setRestaurantStatusFilter("PENDING_REVIEW");
    setRestaurantsLoaded(false);
    setRestaurantsNextCursor(null);
    setConfirmActivateRestaurant(null);
    setReturningRestaurant(null);
    setReturnReason("");
    setReturnError("");
  }

  async function fetchAdminRestaurantsPage(
    status: AdminRestaurantStatusFilter,
    cursor?: string,
  ): Promise<{ restaurants: AdminRestaurantItem[]; nextCursor: string | null }> {
    const params = new URLSearchParams({ status });
    if (cursor) {
      params.set("cursor", cursor);
    }
    const data = await callProxy<AdminRestaurantsPageResponse | null>(
      `admin/restaurants?${params.toString()}`,
      "GET",
    );
    return {
      restaurants: Array.isArray(data?.restaurants) ? data.restaurants : [],
      nextCursor: typeof data?.nextCursor === "string" ? data.nextCursor : null,
    };
  }

  async function loadInitialDataForRole(role: AdminRole, isActive: () => boolean): Promise<void> {
    if (canLoadAdminStats(role)) {
      const statsData = await callProxy<AdminStats>("admin/stats", "GET");
      if (!isActive()) return;
      setStats(statsData);
      if (canManageAdminRestaurants(role)) {
        const page = await fetchAdminRestaurantsPage("PENDING_REVIEW");
        if (!isActive()) return;
        setRestaurants(page.restaurants);
        setRestaurantsNextCursor(page.nextCursor);
        setRestaurantsLoaded(true);
      }
      return;
    }
    if (role === "REVIEWER") {
      const data = await callProxy<{ cases?: VerificationCase[] } | VerificationCase[]>(
        "admin/verification-cases",
        "GET",
      );
      if (!isActive()) return;
      const list = Array.isArray(data) ? data : (data.cases ?? []);
      setCases(list);
      const firstPending = list.find((c) => c.status === "PENDING_HUMAN");
      if (firstPending) {
        setCaseId(firstPending.id);
      }
      return;
    }
    if (role === "SECURITY") {
      const data = await callProxy<
        { requests?: DataSubjectRequestItem[] } | DataSubjectRequestItem[]
      >("admin/data-subject-requests", "GET");
      if (!isActive()) return;
      const list = Array.isArray(data) ? data : (data.requests ?? []);
      setDsrList(list);
      const firstOpen = list.find((item) => item.status === "OPEN");
      if (firstOpen) {
        setDsrId(firstOpen.id);
      }
    }
  }

  useEffect(() => {
    function handlePasswordChangeRequired() {
      setMustChangePassword(true);
      setTemporaryPassword(null);
      setTempPasswordCopied(false);
    }
    window.addEventListener(ADMIN_PASSWORD_CHANGE_REQUIRED_EVENT, handlePasswordChangeRequired);
    return () => {
      window.removeEventListener(
        ADMIN_PASSWORD_CHANGE_REQUIRED_EVENT,
        handlePasswordChangeRequired,
      );
    };
  }, []);

  useEffect(() => {
    if (activeSection !== "accounts") {
      setTemporaryPassword(null);
      setTempPasswordCopied(false);
    }
  }, [activeSection]);

  useEffect(() => {
    return () => {
      setTemporaryPassword(null);
    };
  }, []);

  useEffect(() => {
    if (!hasSessionCookie) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    const isActive = () => active;
    async function rehydrate() {
      try {
        const me = await callProxy<
          (AdminSessionIdentity & { mustChangePassword?: boolean }) | null
        >("auth/me", "GET");
        if (me?.mustChangePassword === true) {
          if (!isActive()) return;
          setAdminUserId(me.id ?? "activo");
          setAdminSessionLabel(formatAdminSessionLabel(me));
          setAdminRole(null);
          setActiveSection(null);
          setMustChangePassword(true);
          return;
        }
        const adminMe = await callProxy<{ role?: unknown } | null>("admin/me", "GET");
        const role = parseAdminRole(adminMe?.role);
        if (role === null) {
          throw new Error("Esta cuenta no tiene permisos administrativos.");
        }
        if (!isActive()) return;
        setMustChangePassword(false);
        setAdminUserId(me?.id ?? "activo");
        setAdminRole(role);
        setAdminSessionLabel(formatAdminSessionLabel(me));
        setActiveSection(getInitialSectionForRole(role));
        try {
          await loadInitialDataForRole(role, isActive);
        } catch (err) {
          if (isActive()) {
            setErrorMessage(
              err instanceof Error ? err.message : "No se pudieron cargar los datos iniciales.",
            );
          }
        }
      } catch {
        if (!isActive()) return;
        setAdminUserId(null);
        setAdminRole(null);
        setAdminSessionLabel(null);
        setActiveSection(null);
        setMustChangePassword(false);
      } finally {
        if (isActive()) {
          setCheckingSession(false);
        }
      }
    }
    void rehydrate();
    return () => {
      active = false;
    };
  }, [hasSessionCookie]);

  useEffect(() => {
    if (confirmActivateRestaurant === null && returningRestaurant === null) {
      return;
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && loadingAction === null) {
        setConfirmActivateRestaurant(null);
        setReturningRestaurant(null);
        setReturnReason("");
        setReturnError("");
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [confirmActivateRestaurant, returningRestaurant, loadingAction]);

  async function completeAdminSessionAfterAuth(
    userId: string,
    sessionLabel: string,
    successText: string,
  ): Promise<void> {
    let role: AdminRole | null = null;
    try {
      const adminMe = await callProxy<{ role?: unknown } | null>("admin/me", "GET");
      role = parseAdminRole(adminMe?.role);
    } catch {
      // Mantiene role = null para cerrar sesión si no tiene permisos administrativos.
    }
    if (role === null) {
      await callProxy<unknown>("auth/logout", "POST").catch(() => undefined);
      setAdminUserId(null);
      setAdminRole(null);
      setAdminSessionLabel(null);
      setActiveSection(null);
      setMustChangePassword(false);
      setStats(null);
      setCases([]);
      setDsrList([]);
      resetRestaurantInboxState();
      resetPasswordFormsState();
      setErrorMessage("Esta cuenta no tiene permisos administrativos.");
      return;
    }
    setMustChangePassword(false);
    setAdminUserId(userId);
    setAdminRole(role);
    setAdminSessionLabel(sessionLabel);
    setActiveSection(getInitialSectionForRole(role));
    setStats(null);
    setCases([]);
    setDsrList([]);
    resetRestaurantInboxState();
    setStatusMessage(successText);
    try {
      await loadInitialDataForRole(role, () => true);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudieron cargar los datos iniciales.",
      );
    }
  }

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("login");
    try {
      const payload = buildAdminLoginPayload(identifier, password);
      const data = await callProxy<
        AdminSessionIdentity & {
          mustChangePassword?: boolean;
          user?: AdminSessionIdentity & { mustChangePassword?: boolean };
        }
      >("auth/login", "POST", payload);
      const resolvedId = data.id ?? data.user?.id ?? "activo";
      const resolvedLabel = formatAdminSessionLabel(data.user ?? data, identifier);
      const needsChange =
        data.mustChangePassword === true || data.user?.mustChangePassword === true;
      if (needsChange) {
        setAdminUserId(resolvedId);
        setAdminSessionLabel(resolvedLabel);
        setAdminRole(null);
        setActiveSection(null);
        setMustChangePassword(true);
        setPassword("");
        resetPasswordFormsState();
        return;
      }
      await completeAdminSessionAfterAuth(
        resolvedId,
        resolvedLabel,
        "Sesión administrativa iniciada.",
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo iniciar sesión.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleLogout() {
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("logout");
    try {
      await callProxy<unknown>("auth/logout", "POST");
    } catch {
      // Limpiamos el estado local aunque falle el cierre remoto.
    } finally {
      setAdminUserId(null);
      setAdminRole(null);
      setAdminSessionLabel(null);
      setActiveSection(null);
      setMustChangePassword(false);
      setCases([]);
      setCaseId("");
      setStats(null);
      setCancelOrderId("");
      resetOrderCancel();
      resetRestaurantInboxState();
      resetPasswordFormsState();
      setDsrList([]);
      setDsrId("");
      setStatusMessage("Sesión administrativa cerrada.");
      setLoadingAction(null);
    }
  }

  async function handleSubmitChangePassword(e: FormEvent) {
    e.preventDefault();
    if (loadingAction !== null) {
      return;
    }
    setChangePasswordError("");
    setChangePasswordSuccess("");
    const validated = validateAdminChangePasswordFields({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!validated.ok) {
      setChangePasswordError(validated.message);
      return;
    }
    const wasForced = mustChangePassword;
    setLoadingAction("change-password");
    try {
      await callProxy<{ ok: boolean; mustChangePassword: boolean }>(
        "auth/change-password",
        "POST",
        validated.payload,
      );
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setShowCurrentPassword(false);
      setShowNewPassword(false);
      setShowConfirmPassword(false);
      if (wasForced) {
        await completeAdminSessionAfterAuth(
          adminUserId ?? "activo",
          adminSessionLabel ?? "Sesión activa",
          "Contraseña actualizada. Sesión administrativa lista.",
        );
      } else {
        setChangePasswordSuccess("Contraseña actualizada correctamente.");
      }
    } catch (err) {
      setChangePasswordError(
        err instanceof Error ? err.message : "No se pudo cambiar la contraseña.",
      );
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleResetUserPassword(e: FormEvent) {
    e.preventDefault();
    if (!canManageAdminAccounts(adminRole) || loadingAction !== null) {
      return;
    }
    setResetError("");
    setErrorMessage("");
    setStatusMessage("");
    const payload = buildAdminResetPasswordPayload(resetIdentifier, resetReason);
    if (payload === null) {
      setResetError(
        `Ingresa un correo o teléfono válido y un motivo entre ${String(ADMIN_PASSWORD_RESET_REASON_MIN)} y ${String(ADMIN_PASSWORD_RESET_REASON_MAX)} caracteres.`,
      );
      return;
    }
    setLoadingAction("reset-password");
    try {
      const res = await callProxy<{ temporaryPassword: string }>(
        "admin/users/reset-password",
        "POST",
        payload,
      );
      setTemporaryPassword(res.temporaryPassword);
      setTempPasswordCopied(false);
      setResetIdentifier("");
      setResetReason("");
      setStatusMessage("Contraseña temporal generada. Entrégala por un canal seguro.");
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo restablecer la contraseña.";
      setResetError(msg);
      setErrorMessage(msg);
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleCopyTemporaryPassword() {
    if (!temporaryPassword) {
      return;
    }
    try {
      await navigator.clipboard.writeText(temporaryPassword);
      setTempPasswordCopied(true);
    } catch {
      setResetError("No se pudo copiar automáticamente. Cópiala manualmente desde el recuadro.");
    }
  }

  async function handleLoadCases(silentStatus = false) {
    setErrorMessage("");
    if (!silentStatus) {
      setStatusMessage("");
    }
    setLoadingAction("cases");
    try {
      const data = await callProxy<{ cases?: VerificationCase[] } | VerificationCase[]>(
        "admin/verification-cases",
        "GET",
      );
      const list = Array.isArray(data) ? data : (data.cases ?? []);
      setCases(list);
      const firstPending = list.find((c) => c.status === "PENDING_HUMAN");
      if (firstPending) {
        setCaseId(firstPending.id);
      }
      if (!silentStatus) {
        setStatusMessage(`Casos cargados: ${String(list.length)}`);
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudieron cargar los casos.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleDecideCase(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("decide");
    try {
      const payload = buildVerificationDecisionPayload({
        outcome,
        reasonCode,
        comment,
      });
      await callProxy<{ decided: boolean }>(
        `admin/verification-cases/${encodeURIComponent(caseId.trim())}/decision`,
        "POST",
        payload,
      );
      await handleLoadCases(true);
      setStatusMessage(`Decisión registrada: ${verificationOutcomeLabel(payload.outcome)}`);
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo registrar la decisión.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleAcknowledgeDeclaration(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("ack");
    try {
      const res = await callProxy<{ acknowledged?: boolean; status?: string } | null>(
        `admin/declarations/${encodeURIComponent(declarationId.trim())}/acknowledge`,
        "POST",
        {
          note: ackReference,
        },
      );
      setStatusMessage(
        res?.acknowledged ? "Declaración reconocida." : `Declaración: ${res?.status ?? "OK"}`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo reconocer la declaración.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleLoadStats() {
    setErrorMessage("");
    setLoadingAction("stats");
    try {
      const data = await callProxy<AdminStats>("admin/stats", "GET");
      setStats(data);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudieron consultar las estadísticas.",
      );
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleLoadDsr(silentStatus = false) {
    setErrorMessage("");
    if (!silentStatus) {
      setStatusMessage("");
    }
    setLoadingAction("dsr-list");
    try {
      const data = await callProxy<
        { requests?: DataSubjectRequestItem[] } | DataSubjectRequestItem[]
      >("admin/data-subject-requests", "GET");
      const list = Array.isArray(data) ? data : (data.requests ?? []);
      setDsrList(list);
      const firstOpen = list.find((item) => item.status === "OPEN");
      if (firstOpen) {
        setDsrId(firstOpen.id);
      }
      if (!silentStatus) {
        setStatusMessage(`Solicitudes de habeas data cargadas: ${String(list.length)}`);
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudieron cargar las solicitudes de privacidad.",
      );
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleProcessDsr(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("dsr-process");
    try {
      const res = await callProxy<{ id: string; status: string; anonymizedOrders?: number }>(
        `data-subject-requests/${encodeURIComponent(dsrId.trim())}/process`,
        "POST",
        { action: dsrAction },
      );
      await handleLoadDsr(true);
      setStatusMessage(`Solicitud de habeas data actualizada: ${dsrStatusLabel(res.status)}`);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo procesar la solicitud de habeas data.",
      );
    } finally {
      setLoadingAction(null);
    }
  }

  function resetOrderCancel() {
    setCancelOrder(null);
    setCancelConfirmOpen(false);
    setCancelReason("");
  }

  async function handleLookupOrder(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    resetOrderCancel();
    if (!canCancelAdminOrders(adminRole)) {
      return;
    }
    const orderId = normalizeAdminOrderId(cancelOrderId);
    if (orderId === null) {
      setErrorMessage("Escribe un identificador de pedido válido.");
      return;
    }
    setLoadingAction("order-lookup");
    try {
      const data = await callProxy<AdminOrderLookup>(
        `admin/orders/${encodeURIComponent(orderId)}`,
        "GET",
      );
      setCancelOrder({ id: data.id, referenceCode: data.referenceCode, status: data.status });
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo consultar el pedido.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleConfirmOrderCancel(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    if (cancelOrder === null || !canCancelAdminOrders(adminRole)) {
      return;
    }
    const payload = buildAdminCancelOrderPayload(cancelReason);
    if (payload === null) {
      setErrorMessage(
        `El motivo de cancelación es obligatorio (máximo ${String(ADMIN_ORDER_CANCEL_REASON_MAX)} caracteres).`,
      );
      return;
    }
    setLoadingAction("order-cancel");
    try {
      const res = await callProxy<{ status: string }>(
        `admin/orders/${encodeURIComponent(cancelOrder.id)}/cancel`,
        "POST",
        payload,
      );
      setCancelOrder({ ...cancelOrder, status: res.status });
      setCancelConfirmOpen(false);
      setCancelReason("");
      setStatusMessage(
        `Pedido ${cancelOrder.referenceCode} actualizado: ${orderStatusLabel(res.status)}`,
      );
      if (stats !== null) {
        await handleLoadStats();
      }
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo cancelar el pedido.");
    } finally {
      setLoadingAction(null);
    }
  }

  function renderOrderCancel() {
    if (!canCancelAdminOrders(adminRole)) {
      return null;
    }
    const cancellable = cancelOrder !== null && isAdminCancellableOrderStatus(cancelOrder.status);
    return (
      <div data-testid="admin-order-cancel" style={{ marginTop: "18px" }}>
        <h3 style={{ margin: "0 0 8px", fontSize: "0.95rem" }}>Cancelar un pedido</h3>
        <form
          className="adm-form"
          onSubmit={(e) => {
            void handleLookupOrder(e);
          }}
        >
          <label className="adm-field">
            Identificador del pedido
            <input
              className="adm-input"
              name="orderId"
              value={cancelOrderId}
              onChange={(e) => {
                setCancelOrderId(e.target.value);
                resetOrderCancel();
              }}
              maxLength={64}
              autoComplete="off"
              required
            />
          </label>
          <button
            type="submit"
            className="adm-btn"
            data-testid="admin-order-lookup-btn"
            disabled={loadingAction !== null}
          >
            {loadingAction === "order-lookup" ? "Consultando..." : "Consultar pedido"}
          </button>
        </form>
        {cancelOrder !== null ? (
          <div
            className="adm-case-item"
            data-testid="admin-order-summary"
            style={{ marginTop: 12 }}
          >
            Pedido <strong>{cancelOrder.referenceCode}</strong> — Estado:{" "}
            <strong>{orderStatusLabel(cancelOrder.status)}</strong>
            {!cancellable ? (
              <span data-testid="admin-order-not-cancellable" style={{ display: "block" }}>
                Este pedido ya no se puede cancelar desde operaciones.
              </span>
            ) : null}
          </div>
        ) : null}
        {cancellable && !cancelConfirmOpen ? (
          <button
            type="button"
            className="adm-btn adm-btn--danger"
            data-testid="admin-order-cancel-btn"
            style={{ marginTop: 12 }}
            disabled={loadingAction !== null}
            onClick={() => {
              setCancelConfirmOpen(true);
            }}
          >
            Cancelar pedido
          </button>
        ) : null}
        {cancellable && cancelConfirmOpen ? (
          <form
            className="adm-form"
            data-testid="admin-order-cancel-confirm"
            style={{ marginTop: 12 }}
            onSubmit={(e) => {
              void handleConfirmOrderCancel(e);
            }}
          >
            <label className="adm-field">
              Motivo de cancelación
              <input
                className="adm-input"
                name="cancelReason"
                value={cancelReason}
                onChange={(e) => {
                  setCancelReason(e.target.value);
                }}
                maxLength={ADMIN_ORDER_CANCEL_REASON_MAX}
                required
              />
            </label>
            <button
              type="submit"
              className="adm-btn adm-btn--danger"
              data-testid="admin-order-confirm-cancel-btn"
              disabled={
                loadingAction !== null || buildAdminCancelOrderPayload(cancelReason) === null
              }
            >
              {loadingAction === "order-cancel" ? "Cancelando..." : "Confirmar cancelación"}
            </button>
            <button
              type="button"
              className="adm-btn"
              data-testid="admin-order-cancel-back-btn"
              disabled={loadingAction !== null}
              onClick={() => {
                setCancelConfirmOpen(false);
                setCancelReason("");
              }}
            >
              Volver
            </button>
          </form>
        ) : null}
      </div>
    );
  }

  async function handleLoadRestaurants(
    status: AdminRestaurantStatusFilter = restaurantStatusFilter,
    silentStatus = false,
    options?: { cursor?: string; append?: boolean },
  ) {
    if (!canManageAdminRestaurants(adminRole)) {
      return;
    }
    setErrorMessage("");
    if (!silentStatus) {
      setStatusMessage("");
    }
    setLoadingAction("restaurants-list");
    try {
      const page = await fetchAdminRestaurantsPage(status, options?.cursor);
      setRestaurants((prev) =>
        options?.append ? mergeUniqueAdminRestaurants(prev, page.restaurants) : page.restaurants,
      );
      setRestaurantsNextCursor(page.nextCursor);
      setRestaurantsLoaded(true);
      if (!silentStatus) {
        setStatusMessage(
          `Restaurantes cargados (${adminRestaurantStatusLabel(status)}): ${String(page.restaurants.length)}`,
        );
      }
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudieron cargar los restaurantes.",
      );
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleConfirmActivateRestaurant() {
    if (
      confirmActivateRestaurant === null ||
      !canManageAdminRestaurants(adminRole) ||
      loadingAction !== null
    ) {
      return;
    }
    const target = confirmActivateRestaurant;
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("restaurant-activate");
    try {
      await callProxy<{ status: string }>(
        `admin/restaurants/${encodeURIComponent(target.id)}/activate`,
        "POST",
      );
      setConfirmActivateRestaurant(null);
      const page = await fetchAdminRestaurantsPage(restaurantStatusFilter);
      setRestaurants(page.restaurants);
      setRestaurantsNextCursor(page.nextCursor);
      setRestaurantsLoaded(true);
      setStatusMessage(
        `Restaurante ${target.tradeName} activado. Ya puede recibir y publicar domicilios.`,
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : "No se pudo activar el restaurante.");
    } finally {
      setLoadingAction(null);
    }
  }

  async function handleConfirmReturnRestaurant(e: FormEvent) {
    e.preventDefault();
    if (
      returningRestaurant === null ||
      !canManageAdminRestaurants(adminRole) ||
      loadingAction !== null
    ) {
      return;
    }
    const payload = buildAdminReturnRestaurantPayload(returnReason);
    if (payload === null) {
      setReturnError(
        `Escribe un motivo entre ${String(ADMIN_RESTAURANT_RETURN_REASON_MIN)} y ${String(ADMIN_RESTAURANT_RETURN_REASON_MAX)} caracteres.`,
      );
      return;
    }
    const target = returningRestaurant;
    setReturnError("");
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("restaurant-return");
    try {
      await callProxy<{ status: string; reviewNote: string }>(
        `admin/restaurants/${encodeURIComponent(target.id)}/return`,
        "POST",
        payload,
      );
      setReturningRestaurant(null);
      setReturnReason("");
      const page = await fetchAdminRestaurantsPage(restaurantStatusFilter);
      setRestaurants(page.restaurants);
      setRestaurantsNextCursor(page.nextCursor);
      setRestaurantsLoaded(true);
      setStatusMessage(`Restaurante ${target.tradeName} devuelto a borrador.`);
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "No se pudo devolver el restaurante a borrador.";
      setReturnError(msg);
      setErrorMessage(msg);
    } finally {
      setLoadingAction(null);
    }
  }

  function renderSection(section: AdminSectionId) {
    if (!canAccessSection(adminRole, section)) {
      return null;
    }

    if (section === "system") {
      return <AdminSystemStatus key="system" />;
    }

    if (section === "legal") {
      return <AdminLegalCatalog key="legal" />;
    }

    if (section === "stats") {
      return (
        <section
          key="stats"
          id="admin-estadisticas"
          data-testid="section-stats"
          className="adm-card"
        >
          <h2 className="adm-card-title">
            <BarChart3 size={20} aria-hidden="true" />
            Estadísticas operativas
          </h2>
          <button
            type="button"
            className="adm-btn"
            disabled={loadingAction !== null}
            onClick={() => {
              void handleLoadStats();
            }}
          >
            {loadingAction === "stats" ? "Consultando..." : "Consultar estadísticas"}
          </button>
          {stats ? (
            <div data-testid="admin-stats">
              <div className="adm-stats-grid">
                <div className="adm-stat-box">
                  <div className="adm-stat-value">{stats.eligibleCouriers}</div>
                  <div>Domiciliarios aprobados y disponibles</div>
                </div>
                <div className="adm-stat-box">
                  <div className="adm-stat-value">{stats.openIncidents}</div>
                  <div>Incidentes abiertos</div>
                </div>
                <div className="adm-stat-box">
                  <div className="adm-stat-value">
                    {stats.medianAcceptSeconds !== null
                      ? `${String(stats.medianAcceptSeconds)} s`
                      : "—"}
                  </div>
                  <div>Mediana de aceptación</div>
                </div>
              </div>
              <div style={{ marginTop: "14px" }} data-testid="admin-stats-by-status">
                <h3 style={{ margin: "0 0 8px", fontSize: "0.95rem" }}>Pedidos por estado</h3>
                <ul className="adm-case-list">
                  {Object.entries(stats.ordersByStatus).map(([statusKey, count]) => (
                    <li key={statusKey} className="adm-case-item">
                      <strong>{orderStatusLabel(statusKey)}</strong>: {count}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ) : null}
          {renderOrderCancel()}
        </section>
      );
    }

    if (section === "restaurants") {
      const emptyLabel =
        restaurantStatusFilter === "PENDING_REVIEW"
          ? "No hay restaurantes en revisión."
          : restaurantStatusFilter === "DRAFT"
            ? "No hay restaurantes en borrador."
            : "No hay restaurantes activos.";
      return (
        <section
          key="restaurants"
          id="admin-restaurantes"
          data-testid="section-restaurants"
          className="adm-card"
        >
          <h2 className="adm-card-title">
            <Store size={20} aria-hidden="true" />
            Restaurantes en revisión
          </h2>
          <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
            Revisa los registros enviados por restaurantes para activarlos o devolverlos a borrador
            con motivo.
          </p>

          <div className="adm-btn-row" style={{ alignItems: "flex-end", marginBottom: "12px" }}>
            <label
              className="adm-field"
              style={{ flex: "1 1 180px", minWidth: 0 }}
              htmlFor="admin-restaurant-status-filter"
            >
              Estado
              <select
                id="admin-restaurant-status-filter"
                className="adm-select"
                data-testid="admin-restaurants-status-filter"
                value={restaurantStatusFilter}
                disabled={loadingAction !== null}
                onChange={(e) => {
                  const next = e.target.value as AdminRestaurantStatusFilter;
                  setRestaurantStatusFilter(next);
                  void handleLoadRestaurants(next, true);
                }}
              >
                <option value="PENDING_REVIEW">En revisión</option>
                <option value="DRAFT">En borrador</option>
                <option value="ACTIVE">Activos</option>
              </select>
            </label>
            <button
              type="button"
              className="adm-btn adm-btn--secondary"
              data-testid="admin-restaurants-refresh-btn"
              disabled={loadingAction !== null}
              onClick={() => {
                void handleLoadRestaurants(restaurantStatusFilter, false);
              }}
            >
              {loadingAction === "restaurants-list" ? "Cargando..." : "Actualizar"}
            </button>
          </div>

          {loadingAction === "restaurants-list" && !restaurantsLoaded ? (
            <p
              data-testid="admin-restaurants-loading"
              style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: "12px" }}
            >
              Cargando restaurantes...
            </p>
          ) : restaurants.length === 0 ? (
            <p
              data-testid="admin-restaurants-empty"
              style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: "12px" }}
            >
              {emptyLabel}
            </p>
          ) : (
            <ul data-testid="admin-restaurants-list" className="adm-case-list">
              {restaurants.map((restaurant) => (
                <li
                  key={restaurant.id}
                  data-testid={`admin-restaurant-card-${restaurant.id}`}
                  className="adm-case-item"
                  style={{ display: "grid", gap: "10px", padding: "14px 12px" }}
                >
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "8px",
                    }}
                  >
                    <div style={{ minWidth: 0 }}>
                      <strong style={{ fontSize: "1rem", display: "block" }}>
                        {restaurant.tradeName}
                      </strong>
                      <span style={{ color: "var(--dg-text-muted)", fontSize: "0.84rem" }}>
                        {restaurant.legalName}
                      </span>
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: "6px" }}>
                      <span className="adm-role-pill">
                        {adminRestaurantStatusLabel(restaurant.status)}
                      </span>
                      <span
                        data-testid={`admin-restaurant-age-${restaurant.id}`}
                        style={{
                          fontSize: "0.82rem",
                          color: "var(--dg-text-muted)",
                          alignSelf: "center",
                        }}
                      >
                        {formatRelativeAgeEs(restaurant.createdAt)}
                      </span>
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: "4px", fontSize: "0.86rem" }}>
                    <div>
                      <strong>NIT:</strong> {restaurant.nit}
                    </div>
                    <div>
                      <strong>Teléfono:</strong> {restaurant.phoneE164}
                    </div>
                    <div>
                      <strong>Correo:</strong> {restaurant.email}
                    </div>
                  </div>

                  <div style={{ display: "grid", gap: "6px" }}>
                    <strong style={{ fontSize: "0.86rem" }}>Sucursales</strong>
                    {restaurant.branches.length === 0 ? (
                      <span style={{ color: "var(--dg-text-muted)", fontSize: "0.84rem" }}>
                        Sin sucursales registradas.
                      </span>
                    ) : (
                      <ul
                        style={{
                          listStyle: "none",
                          margin: 0,
                          padding: 0,
                          display: "grid",
                          gap: "6px",
                        }}
                      >
                        {restaurant.branches.map((branch) => (
                          <li
                            key={branch.id}
                            data-testid={`admin-restaurant-branch-${branch.id}`}
                            style={{
                              background: "#ffffff",
                              border: "1px solid var(--dg-border)",
                              borderRadius: "8px",
                              padding: "8px 10px",
                              display: "grid",
                              gap: "4px",
                            }}
                          >
                            <div style={{ fontWeight: 600 }}>{branch.name}</div>
                            <div style={{ color: "var(--dg-text-muted)", fontSize: "0.84rem" }}>
                              {branch.addressLine}
                            </div>
                            {!branch.hasLocation || !branch.hasHours ? (
                              <div className="adm-btn-row" style={{ gap: "6px" }}>
                                {!branch.hasLocation ? (
                                  <span className="adm-warn-pill">Sin ubicación</span>
                                ) : null}
                                {!branch.hasHours ? (
                                  <span className="adm-warn-pill">Sin horarios</span>
                                ) : null}
                              </div>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>

                  {restaurant.status === "PENDING_REVIEW" ? (
                    <div className="adm-btn-row" style={{ marginTop: "4px" }}>
                      <button
                        type="button"
                        className="adm-btn"
                        data-testid={`admin-restaurant-activate-btn-${restaurant.id}`}
                        disabled={loadingAction !== null}
                        onClick={() => {
                          setErrorMessage("");
                          setStatusMessage("");
                          setConfirmActivateRestaurant(restaurant);
                        }}
                      >
                        Activar
                      </button>
                      <button
                        type="button"
                        className="adm-btn adm-btn--secondary"
                        data-testid={`admin-restaurant-return-btn-${restaurant.id}`}
                        disabled={loadingAction !== null}
                        onClick={() => {
                          setErrorMessage("");
                          setStatusMessage("");
                          setReturnReason("");
                          setReturnError("");
                          setReturningRestaurant(restaurant);
                        }}
                      >
                        Devolver…
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}

          {restaurantsNextCursor !== null ? (
            <div style={{ marginTop: "12px" }}>
              <button
                type="button"
                className="adm-btn adm-btn--secondary"
                data-testid="admin-restaurants-load-more"
                disabled={loadingAction !== null}
                onClick={() => {
                  void handleLoadRestaurants(restaurantStatusFilter, true, {
                    cursor: restaurantsNextCursor,
                    append: true,
                  });
                }}
              >
                {loadingAction === "restaurants-list" ? "Cargando..." : "Cargar más"}
              </button>
            </div>
          ) : null}
        </section>
      );
    }

    if (section === "verification") {
      return (
        <section
          key="verification"
          id="admin-verificacion"
          data-testid="section-verification"
          className="adm-card"
        >
          <h2 className="adm-card-title">
            <FileCheck2 size={20} aria-hidden="true" />
            Bandeja de verificación de domiciliarios
          </h2>
          <button
            type="button"
            className="adm-btn"
            disabled={loadingAction !== null}
            onClick={() => {
              void handleLoadCases();
            }}
          >
            {loadingAction === "cases" ? "Cargando..." : "Cargar casos"}
          </button>

          {cases.length > 0 ? (
            <ul data-testid="verification-cases-list" className="adm-case-list">
              {cases.map((c) => {
                const isSelected = caseId === c.id;
                const lastDecisionReason = formatVerificationLastDecisionReason(c.lastDecision);
                return (
                  <li
                    key={c.id}
                    data-testid={`verification-case-item-${c.id}`}
                    className="adm-case-item"
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      justifyContent: "space-between",
                      alignItems: "center",
                      gap: "10px",
                    }}
                  >
                    <span style={{ minWidth: 0, flex: "1 1 200px", overflowWrap: "anywhere" }}>
                      Domiciliario: <strong>{c.courierName?.trim() || "Domiciliario"}</strong> ·
                      Enviado: {formatBogotaDateTime(c.submittedAt)} — Estado:{" "}
                      <strong>{verificationCaseStatusLabel(c.status)}</strong>
                      {lastDecisionReason ? (
                        <span
                          data-testid={`verification-case-reason-${c.id}`}
                          style={{ display: "block", marginTop: "4px" }}
                        >
                          {lastDecisionReason}
                        </span>
                      ) : null}
                    </span>
                    <button
                      type="button"
                      className="adm-btn"
                      onClick={() => {
                        setCaseId(c.id);
                      }}
                    >
                      {isSelected ? "Seleccionado" : "Seleccionar"}
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          <form
            onSubmit={(e) => {
              void handleDecideCase(e);
            }}
            className="adm-form"
            style={{ marginTop: "1rem" }}
          >
            <label className="adm-field">
              Caso a decidir
              {cases.length > 0 ? (
                <select
                  className="adm-select"
                  name="caseId"
                  value={caseId}
                  onChange={(e) => {
                    setCaseId(e.target.value);
                  }}
                  required
                >
                  {cases.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.courierName?.trim() || "Domiciliario"} ·{" "}
                      {formatBogotaDateTime(c.submittedAt)}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  className="adm-input"
                  name="caseId"
                  value={caseId}
                  onChange={(e) => {
                    setCaseId(e.target.value);
                  }}
                  placeholder="Carga los casos pendientes arriba"
                  required
                />
              )}
            </label>
            <label className="adm-field">
              Resultado
              <select
                className="adm-select"
                name="outcome"
                value={outcome}
                onChange={(e) => {
                  setOutcome(e.target.value as VerificationOutcome);
                }}
              >
                <option value="APPROVED">{verificationOutcomeActionLabel("APPROVED")}</option>
                <option value="REJECTED">{verificationOutcomeActionLabel("REJECTED")}</option>
                <option value="NEEDS_CHANGES">
                  {verificationOutcomeActionLabel("NEEDS_CHANGES")}
                </option>
              </select>
            </label>
            <label className="adm-field">
              Código de motivo
              <input
                className="adm-input"
                name="reasonCode"
                value={reasonCode}
                onChange={(e) => {
                  setReasonCode(e.target.value);
                }}
                pattern="[A-Za-z0-9_]{1,64}"
                required
              />
            </label>
            <label className="adm-field">
              Comentario
              <input
                className="adm-input"
                name="comment"
                maxLength={2000}
                value={comment}
                onChange={(e) => {
                  setComment(e.target.value);
                }}
                required
              />
            </label>
            <div>
              <button type="submit" className="adm-btn" disabled={loadingAction !== null}>
                {loadingAction === "decide" ? "Registrando..." : "Registrar decisión"}
              </button>
            </div>
          </form>
        </section>
      );
    }

    if (section === "subscriptions") {
      return (
        <section
          key="subscriptions"
          id="admin-suscripciones"
          data-testid="section-subscriptions"
          className="adm-card"
        >
          <h2 className="adm-card-title">
            <CreditCard size={20} aria-hidden="true" />
            Reconocimiento de declaración de suscripción
          </h2>
          <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
            DOMIGOO no procesa pagos electrónicos desde este panel. Aquí únicamente se reconoce una
            declaración de transferencia o pago reportada por el restaurante.
          </p>
          <form
            onSubmit={(e) => {
              void handleAcknowledgeDeclaration(e);
            }}
            className="adm-form"
          >
            <label className="adm-field">
              ID de declaración
              <input
                className="adm-input"
                name="declarationId"
                value={declarationId}
                onChange={(e) => {
                  setDeclarationId(e.target.value);
                }}
                required
              />
            </label>
            <label className="adm-field">
              Referencia o nota de verificación
              <input
                className="adm-input"
                name="ackReference"
                maxLength={200}
                value={ackReference}
                onChange={(e) => {
                  setAckReference(e.target.value);
                }}
                required
              />
            </label>
            <div>
              <button type="submit" className="adm-btn" disabled={loadingAction !== null}>
                {loadingAction === "ack" ? "Reconociendo..." : "Reconocer declaración de pago"}
              </button>
            </div>
          </form>
        </section>
      );
    }

    if (section === "accounts") {
      return (
        <section
          key="accounts"
          id="admin-cuentas"
          data-testid="section-accounts"
          className="adm-card"
        >
          <h2 className="adm-card-title">
            <KeyRound size={20} aria-hidden="true" />
            Cuentas y restablecimiento de contraseña
          </h2>
          <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
            Genera una contraseña temporal para un restaurante o domiciliario que olvidó su clave.
            No se envía correo electrónico; todas las sesiones previas de esa cuenta se cierran de
            inmediato.
          </p>

          <form
            className="adm-form"
            data-testid="admin-reset-password-form"
            onSubmit={(e) => {
              void handleResetUserPassword(e);
            }}
          >
            <label className="adm-field" htmlFor="admin-reset-identifier">
              Correo o teléfono del usuario (+57...)
              <input
                id="admin-reset-identifier"
                className="adm-input"
                name="resetIdentifier"
                data-testid="admin-reset-identifier-input"
                value={resetIdentifier}
                onChange={(e) => {
                  setResetIdentifier(e.target.value);
                  if (resetError) setResetError("");
                }}
                placeholder="usuario@ejemplo.com o +573001112233"
                autoComplete="off"
                required
              />
            </label>

            <label className="adm-field" htmlFor="admin-reset-reason">
              Motivo del restablecimiento (obligatorio)
              <textarea
                id="admin-reset-reason"
                className="adm-textarea"
                name="resetReason"
                data-testid="admin-reset-reason-input"
                value={resetReason}
                onChange={(e) => {
                  setResetReason(e.target.value);
                  if (resetError) setResetError("");
                }}
                minLength={ADMIN_PASSWORD_RESET_REASON_MIN}
                maxLength={ADMIN_PASSWORD_RESET_REASON_MAX}
                placeholder="Ejemplo: Solicitud verificada por llamada del propietario del restaurante."
                required
              />
            </label>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                gap: "8px",
                fontSize: "0.82rem",
                color: "var(--dg-text-muted)",
              }}
            >
              <span>
                Mínimo {ADMIN_PASSWORD_RESET_REASON_MIN} caracteres, máximo{" "}
                {ADMIN_PASSWORD_RESET_REASON_MAX}.
              </span>
              <span data-testid="admin-reset-reason-counter">
                {resetReason.trim().length}/{ADMIN_PASSWORD_RESET_REASON_MAX}
              </span>
            </div>

            {resetError ? (
              <div
                role="alert"
                className="adm-alert adm-alert--error"
                data-testid="admin-reset-password-error"
              >
                {resetError}
              </div>
            ) : null}

            <div>
              <button
                type="submit"
                className="adm-btn"
                data-testid="admin-reset-password-submit-btn"
                disabled={
                  loadingAction !== null ||
                  buildAdminResetPasswordPayload(resetIdentifier, resetReason) === null
                }
              >
                {loadingAction === "reset-password"
                  ? "Restableciendo..."
                  : "Restablecer contraseña"}
              </button>
            </div>
          </form>

          {temporaryPassword !== null ? (
            <div
              className="adm-case-item"
              data-testid="admin-temp-password-box"
              style={{
                marginTop: "16px",
                padding: "14px 12px",
                display: "grid",
                gap: "10px",
                borderColor: "var(--domigoo-indigo)",
              }}
            >
              <strong style={{ fontSize: "0.95rem" }}>Contraseña temporal generada</strong>
              <div
                data-testid="admin-temp-password-value"
                style={{
                  fontFamily: "monospace",
                  fontSize: "1.1rem",
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  padding: "10px 12px",
                  borderRadius: "8px",
                  background: "#ffffff",
                  border: "1px solid var(--dg-border-strong)",
                  overflowWrap: "anywhere",
                }}
              >
                {temporaryPassword}
              </div>
              <p
                data-testid="admin-temp-password-notice"
                style={{ margin: 0, fontSize: "0.88rem", color: "var(--domigoo-indigo)" }}
              >
                {TEMP_PASSWORD_NOTICE}
              </p>
              <div className="adm-btn-row">
                <button
                  type="button"
                  className="adm-btn"
                  data-testid="admin-temp-password-copy-btn"
                  onClick={() => {
                    void handleCopyTemporaryPassword();
                  }}
                >
                  {tempPasswordCopied ? "Copiada" : "Copiar"}
                </button>
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary"
                  data-testid="admin-temp-password-close-btn"
                  onClick={() => {
                    setTemporaryPassword(null);
                    setTempPasswordCopied(false);
                  }}
                >
                  Cerrar
                </button>
              </div>
            </div>
          ) : null}
        </section>
      );
    }

    return (
      <section
        key="privacy"
        id="admin-privacidad"
        data-testid="section-privacy"
        className="adm-card"
      >
        <h2 className="adm-card-title">
          <Lock size={20} aria-hidden="true" />
          Privacidad y solicitudes de habeas data
        </h2>
        <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
          Bandeja de solicitudes de derechos de privacidad. Desde aquí puedes consultar y procesar
          solicitudes de acceso, corrección, supresión o revocatoria.
        </p>
        <button
          type="button"
          className="adm-btn"
          disabled={loadingAction !== null}
          onClick={() => {
            void handleLoadDsr();
          }}
        >
          {loadingAction === "dsr-list" ? "Cargando..." : "Cargar solicitudes"}
        </button>

        {dsrList.length > 0 ? (
          <ul data-testid="dsr-list" className="adm-case-list">
            {dsrList.map((item) => {
              const isSelected = dsrId === item.id;
              return (
                <li
                  key={item.id}
                  className="adm-case-item"
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    justifyContent: "space-between",
                    alignItems: "center",
                    gap: "10px",
                  }}
                >
                  <span>
                    Tipo: <strong>{dsrTypeLabel(item.type)}</strong> · Abierta:{" "}
                    {formatBogotaDateTime(item.openedAt)} — Estado:{" "}
                    <strong>{dsrStatusLabel(item.status)}</strong>
                    {item.note ? <span> — Nota: {item.note}</span> : null}
                  </span>
                  {item.status === "OPEN" ? (
                    <button
                      type="button"
                      className="adm-btn"
                      onClick={() => {
                        setDsrId(item.id);
                      }}
                    >
                      {isSelected ? "Seleccionada" : "Seleccionar"}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
        ) : (
          <p
            data-testid="dsr-empty"
            style={{ color: "var(--dg-text-muted)", fontSize: "0.88rem", marginTop: "12px" }}
          >
            No hay solicitudes de habeas data pendientes en este momento.
          </p>
        )}

        <form
          onSubmit={(e) => {
            void handleProcessDsr(e);
          }}
          className="adm-form"
          style={{ marginTop: "1rem" }}
        >
          <label className="adm-field">
            Solicitud a procesar
            {dsrList.some((item) => item.status === "OPEN") ? (
              <select
                className="adm-select"
                name="dsrId"
                value={dsrId}
                onChange={(e) => {
                  setDsrId(e.target.value);
                }}
                required
              >
                {dsrList
                  .filter((item) => item.status === "OPEN")
                  .map((item) => (
                    <option key={item.id} value={item.id}>
                      {dsrTypeLabel(item.type)} · {formatBogotaDateTime(item.openedAt)}
                    </option>
                  ))}
              </select>
            ) : (
              <input
                className="adm-input"
                name="dsrId"
                value={dsrId}
                onChange={(e) => {
                  setDsrId(e.target.value);
                }}
                placeholder="Carga las solicitudes abiertas arriba"
                required
              />
            )}
          </label>
          <label className="adm-field">
            Acción
            <select
              className="adm-select"
              name="dsrAction"
              value={dsrAction}
              onChange={(e) => {
                setDsrAction(e.target.value as DataSubjectRequestAction);
              }}
            >
              <option value="COMPLETE">{dsrActionLabel("COMPLETE")}</option>
              <option value="DENY">{dsrActionLabel("DENY")}</option>
            </select>
          </label>
          <div>
            <button type="submit" className="adm-btn" disabled={loadingAction !== null}>
              {loadingAction === "dsr-process" ? "Procesando..." : "Procesar solicitud"}
            </button>
          </div>
        </form>
      </section>
    );
  }

  function renderChangePasswordForm(mode: "forced" | "voluntary") {
    const idPrefix = mode === "forced" ? "adm-forced-pwd" : "adm-voluntary-pwd";
    return (
      <form
        className="adm-form"
        data-testid={
          mode === "forced"
            ? "admin-forced-change-password-form"
            : "admin-voluntary-change-password-form"
        }
        onSubmit={(e) => {
          void handleSubmitChangePassword(e);
        }}
      >
        {changePasswordSuccess ? (
          <div
            role="status"
            className="adm-alert adm-alert--success"
            data-testid="admin-change-password-success"
          >
            {changePasswordSuccess}
          </div>
        ) : null}

        {changePasswordError ? (
          <div
            role="alert"
            className="adm-alert adm-alert--error"
            data-testid="admin-change-password-error"
          >
            {changePasswordError}
          </div>
        ) : null}

        <div className="adm-field">
          <label htmlFor={`${idPrefix}-current`}>Contraseña actual</label>
          <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
            <input
              id={`${idPrefix}-current`}
              className="adm-input"
              style={{ flex: "1 1 0", minWidth: 0 }}
              name="currentPassword"
              type={showCurrentPassword ? "text" : "password"}
              value={currentPassword}
              onChange={(e) => {
                setCurrentPassword(e.target.value);
                if (changePasswordError) setChangePasswordError("");
              }}
              autoComplete="current-password"
              maxLength={CHANGE_PASSWORD_MAX_LENGTH}
              required
            />
            <button
              type="button"
              className="adm-btn adm-btn--secondary"
              style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
              aria-pressed={showCurrentPassword}
              aria-label={
                showCurrentPassword ? "Ocultar contraseña actual" : "Mostrar contraseña actual"
              }
              onClick={() => {
                setShowCurrentPassword((v) => !v);
              }}
            >
              {showCurrentPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </div>

        <div className="adm-field">
          <label htmlFor={`${idPrefix}-new`}>Nueva contraseña (mínimo 12 caracteres)</label>
          <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
            <input
              id={`${idPrefix}-new`}
              className="adm-input"
              style={{ flex: "1 1 0", minWidth: 0 }}
              name="newPassword"
              type={showNewPassword ? "text" : "password"}
              value={newPassword}
              onChange={(e) => {
                setNewPassword(e.target.value);
                if (changePasswordError) setChangePasswordError("");
              }}
              autoComplete="new-password"
              minLength={CHANGE_PASSWORD_MIN_LENGTH}
              maxLength={CHANGE_PASSWORD_MAX_LENGTH}
              required
            />
            <button
              type="button"
              className="adm-btn adm-btn--secondary"
              style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
              aria-pressed={showNewPassword}
              aria-label={showNewPassword ? "Ocultar nueva contraseña" : "Mostrar nueva contraseña"}
              onClick={() => {
                setShowNewPassword((v) => !v);
              }}
            >
              {showNewPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </div>

        <div className="adm-field">
          <label htmlFor={`${idPrefix}-confirm`}>Confirmar nueva contraseña</label>
          <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
            <input
              id={`${idPrefix}-confirm`}
              className="adm-input"
              style={{ flex: "1 1 0", minWidth: 0 }}
              name="confirmPassword"
              type={showConfirmPassword ? "text" : "password"}
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                if (changePasswordError) setChangePasswordError("");
              }}
              autoComplete="new-password"
              minLength={CHANGE_PASSWORD_MIN_LENGTH}
              maxLength={CHANGE_PASSWORD_MAX_LENGTH}
              required
            />
            <button
              type="button"
              className="adm-btn adm-btn--secondary"
              style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
              aria-pressed={showConfirmPassword}
              aria-label={
                showConfirmPassword
                  ? "Ocultar confirmación de contraseña"
                  : "Mostrar confirmación de contraseña"
              }
              onClick={() => {
                setShowConfirmPassword((v) => !v);
              }}
            >
              {showConfirmPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </div>

        <div className="adm-btn-row">
          <button
            type="submit"
            className="adm-btn"
            data-testid="admin-change-password-submit-btn"
            disabled={loadingAction !== null}
          >
            {loadingAction === "change-password" ? "Guardando..." : "Guardar nueva contraseña"}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="adm-shell">
      <header className="adm-topbar">
        <div className="adm-topbar-inner">
          <div className="adm-brand">
            <img
              src="/brand/domigoo-horizontal-dark.svg"
              alt={appName}
              width={136}
              height={40}
              style={{ display: "block", height: "38px", width: "auto" }}
            />
            <span className="adm-badge">
              <ShieldCheck size={14} aria-hidden="true" />
              Panel Administrativo
            </span>
          </div>
          <span style={{ color: "#C0C6D4", fontSize: "0.85rem" }}>
            Verificación documental, suscripciones, privacidad y operación
          </span>
        </div>
      </header>

      <div className="adm-layout">
        <nav className="adm-sidebar" aria-label="Secciones administrativas">
          <a href="#admin-ingreso" className="adm-nav-item">
            <LogIn size={18} aria-hidden="true" />
            Ingreso
          </a>
          {isAuthenticatedAdmin
            ? allowedSections.map((sectionId) => {
                const meta = ADMIN_SECTION_META[sectionId];
                const isActive = activeSection === sectionId;
                return (
                  <a
                    key={sectionId}
                    href={`#${meta.anchor}`}
                    data-testid={`nav-${sectionId}`}
                    aria-current={isActive ? "page" : undefined}
                    className={`adm-nav-item${isActive ? " adm-nav-item--active" : ""}`}
                    onClick={() => {
                      setActiveSection(sectionId);
                    }}
                  >
                    {sectionIcon(sectionId)}
                    {meta.navLabel}
                  </a>
                );
              })
            : null}
        </nav>

        <main
          className="adm-content"
          data-admin-role={adminRole ?? undefined}
          data-active-section={activeSection ?? undefined}
        >
          {statusMessage ? (
            <div role="status" className="adm-alert adm-alert--success">
              {statusMessage}
            </div>
          ) : null}

          {errorMessage ? (
            <div role="alert" className="adm-alert adm-alert--error">
              {errorMessage}
            </div>
          ) : null}

          {mustChangePassword ? (
            <section
              id="admin-cambiar-contrasena"
              className="adm-card"
              data-testid="admin-force-change-password-screen"
            >
              <h1 className="adm-card-title" style={{ fontSize: "1.25rem" }}>
                <KeyRound size={20} aria-hidden="true" />
                Cambia tu contraseña
              </h1>
              <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
                {adminSessionLabel ?? "Tu cuenta administrativa"} requiere cambiar la contraseña
                antes de acceder al panel.
              </p>
              {renderChangePasswordForm("forced")}
              <div style={{ marginTop: "12px" }}>
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary"
                  disabled={loadingAction !== null}
                  onClick={() => {
                    void handleLogout();
                  }}
                >
                  {loadingAction === "logout" ? "Cerrando..." : "Cerrar sesión"}
                </button>
              </div>
            </section>
          ) : (
            <>
              <section id="admin-ingreso" className="adm-card">
                <h1 className="adm-card-title" style={{ fontSize: "1.25rem" }}>
                  <LogIn size={20} aria-hidden="true" />
                  Ingreso administrativo
                </h1>
                {checkingSession ? (
                  <p style={{ color: "var(--dg-text-muted)", fontSize: "0.9rem", marginTop: 0 }}>
                    Verificando sesión administrativa...
                  </p>
                ) : null}
                {isAuthenticatedAdmin ? (
                  <div style={{ display: "grid", gap: "12px" }}>
                    <div
                      data-testid="admin-session"
                      className="adm-alert adm-alert--success"
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        justifyContent: "space-between",
                        alignItems: "center",
                        gap: "12px",
                      }}
                    >
                      <div
                        style={{
                          display: "flex",
                          flexWrap: "wrap",
                          alignItems: "center",
                          gap: "8px",
                        }}
                      >
                        <span>{adminSessionLabel ?? "Sesión activa"}</span>
                        <span data-testid="admin-role-badge" className="adm-role-pill">
                          {adminRoleLabel(adminRole)}
                        </span>
                      </div>
                      <div className="adm-btn-row">
                        <button
                          type="button"
                          className="adm-btn adm-btn--secondary"
                          data-testid="admin-toggle-change-password-btn"
                          disabled={loadingAction !== null}
                          onClick={() => {
                            setShowVoluntaryPasswordChange((v) => !v);
                            setChangePasswordError("");
                            setChangePasswordSuccess("");
                          }}
                        >
                          {showVoluntaryPasswordChange
                            ? "Ocultar cambio de contraseña"
                            : "Cambiar contraseña"}
                        </button>
                        <button
                          type="button"
                          className="adm-btn"
                          disabled={loadingAction !== null}
                          onClick={() => {
                            void handleLogout();
                          }}
                        >
                          {loadingAction === "logout" ? "Cerrando..." : "Cerrar sesión"}
                        </button>
                      </div>
                    </div>

                    {showVoluntaryPasswordChange ? (
                      <div
                        className="adm-case-item"
                        data-testid="admin-voluntary-change-password"
                        style={{ padding: "14px 12px" }}
                      >
                        <h2
                          className="adm-card-title"
                          style={{ fontSize: "1rem", marginBottom: "8px" }}
                        >
                          <KeyRound size={18} aria-hidden="true" />
                          Cambiar mi contraseña
                        </h2>
                        {renderChangePasswordForm("voluntary")}
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <form
                    onSubmit={(e) => {
                      void handleLogin(e);
                    }}
                    className="adm-form"
                  >
                    <label className="adm-field">
                      Correo o teléfono (+57...)
                      <input
                        className="adm-input"
                        name="identifier"
                        value={identifier}
                        onChange={(e) => {
                          setIdentifier(e.target.value);
                        }}
                        placeholder="admin@ejemplo.com o +573001112233"
                        required
                      />
                    </label>
                    <label className="adm-field">
                      Contraseña
                      <input
                        className="adm-input"
                        name="password"
                        type="password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                        }}
                        required
                      />
                    </label>
                    <div>
                      <button
                        type="submit"
                        className="adm-btn"
                        disabled={checkingSession || loadingAction !== null}
                      >
                        {loadingAction === "login" ? "Entrando..." : "Entrar"}
                      </button>
                    </div>
                  </form>
                )}
              </section>

              {isAuthenticatedAdmin
                ? allowedSections.map((section) => renderSection(section))
                : null}
            </>
          )}
        </main>
      </div>

      {confirmActivateRestaurant !== null ? (
        <div className="adm-modal-backdrop">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="confirm-activate-restaurant-title"
            data-testid="admin-restaurant-activate-dialog"
            className="adm-modal"
          >
            <h2
              id="confirm-activate-restaurant-title"
              className="adm-card-title"
              style={{ marginBottom: 0 }}
            >
              Confirmar activación
            </h2>
            <p style={{ margin: 0, fontSize: "0.95rem" }}>
              ¿Activar {confirmActivateRestaurant.tradeName}? Podrá recibir y publicar domicilios
            </p>
            <div className="adm-btn-row" style={{ justifyContent: "flex-end" }}>
              <button
                type="button"
                className="adm-btn adm-btn--secondary"
                data-testid="admin-restaurant-cancel-activate-btn"
                disabled={loadingAction !== null}
                onClick={() => {
                  setConfirmActivateRestaurant(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="adm-btn"
                data-testid="admin-restaurant-confirm-activate-btn"
                disabled={loadingAction !== null}
                onClick={() => {
                  void handleConfirmActivateRestaurant();
                }}
              >
                {loadingAction === "restaurant-activate" ? "Activando..." : "Confirmar activación"}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {returningRestaurant !== null ? (
        <div className="adm-modal-backdrop">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="return-restaurant-title"
            data-testid="admin-restaurant-return-dialog"
            className="adm-modal"
          >
            <h2 id="return-restaurant-title" className="adm-card-title" style={{ marginBottom: 0 }}>
              Devolver a borrador: {returningRestaurant.tradeName}
            </h2>
            <p style={{ margin: 0, color: "var(--dg-text-muted)", fontSize: "0.88rem" }}>
              Indica qué debe corregir el restaurante antes de volver a enviar su registro. Este
              motivo será visible para los miembros activos del restaurante.
            </p>
            <form
              className="adm-form"
              onSubmit={(e) => {
                void handleConfirmReturnRestaurant(e);
              }}
            >
              <label className="adm-field" htmlFor="admin-restaurant-return-reason">
                Motivo de devolución (obligatorio)
                <textarea
                  id="admin-restaurant-return-reason"
                  className="adm-textarea"
                  name="returnReason"
                  data-testid="admin-restaurant-return-reason-input"
                  value={returnReason}
                  onChange={(e) => {
                    setReturnReason(e.target.value);
                    if (returnError) {
                      setReturnError("");
                    }
                  }}
                  minLength={ADMIN_RESTAURANT_RETURN_REASON_MIN}
                  maxLength={ADMIN_RESTAURANT_RETURN_REASON_MAX}
                  placeholder="Ejemplo: Verifica el NIT y completa el horario de la sucursal principal."
                  required
                />
              </label>
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  gap: "8px",
                  fontSize: "0.82rem",
                  color: "var(--dg-text-muted)",
                }}
              >
                <span>
                  Mínimo {ADMIN_RESTAURANT_RETURN_REASON_MIN} caracteres, máximo{" "}
                  {ADMIN_RESTAURANT_RETURN_REASON_MAX}.
                </span>
                <span data-testid="admin-restaurant-return-counter">
                  {returnReason.trim().length}/{ADMIN_RESTAURANT_RETURN_REASON_MAX}
                </span>
              </div>
              {returnError ? (
                <div
                  role="alert"
                  className="adm-alert adm-alert--error"
                  data-testid="admin-restaurant-return-error"
                >
                  {returnError}
                </div>
              ) : null}
              <div className="adm-btn-row" style={{ justifyContent: "flex-end" }}>
                <button
                  type="button"
                  className="adm-btn adm-btn--secondary"
                  data-testid="admin-restaurant-cancel-return-btn"
                  disabled={loadingAction !== null}
                  onClick={() => {
                    setReturningRestaurant(null);
                    setReturnReason("");
                    setReturnError("");
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="adm-btn adm-btn--danger"
                  data-testid="admin-restaurant-confirm-return-btn"
                  disabled={
                    loadingAction !== null ||
                    buildAdminReturnRestaurantPayload(returnReason) === null
                  }
                >
                  {loadingAction === "restaurant-return"
                    ? "Devolviendo..."
                    : "Confirmar devolución"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
