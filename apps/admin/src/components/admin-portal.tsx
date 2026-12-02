"use client";

import { useEffect, useState, type FormEvent } from "react";
import { BarChart3, CreditCard, FileCheck2, Lock, LogIn, ShieldCheck } from "lucide-react";
import {
  ADMIN_SECTION_META,
  adminRoleLabel,
  canAccessSection,
  canCancelAdminOrders,
  canLoadAdminStats,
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
  buildAdminCancelOrderPayload,
  buildAdminLoginPayload,
  buildVerificationDecisionPayload,
  formatAdminSessionLabel,
  formatBogotaDateTime,
  formatVerificationLastDecisionReason,
  isAdminCancellableOrderStatus,
  normalizeAdminOrderId,
  type AdminSessionIdentity,
  type VerificationCaseLastDecision,
  type VerificationOutcome,
  verificationCaseStatusLabel,
  verificationOutcomeActionLabel,
  verificationOutcomeLabel,
} from "@/lib/contracts";
import { orderStatusLabel } from "@/lib/order-status";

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
    throw new Error(formatAdminApiError(res.status, parsed));
  }
  return parsed as T;
}

function sectionIcon(section: AdminSectionId) {
  switch (section) {
    case "stats":
      return <BarChart3 size={18} aria-hidden="true" />;
    case "verification":
      return <FileCheck2 size={18} aria-hidden="true" />;
    case "subscriptions":
      return <CreditCard size={18} aria-hidden="true" />;
    case "privacy":
      return <Lock size={18} aria-hidden="true" />;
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

  // 4b. Cancelación administrativa de pedidos (SUPERADMIN, OPERATIONS)
  const [cancelOrderId, setCancelOrderId] = useState("");
  const [cancelOrder, setCancelOrder] = useState<AdminOrderLookup | null>(null);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState("");

  // 5. Privacidad / Habeas data (SUPERADMIN, SECURITY)
  const [dsrList, setDsrList] = useState<DataSubjectRequestItem[]>([]);
  const [dsrId, setDsrId] = useState("");
  const [dsrAction, setDsrAction] = useState<DataSubjectRequestAction>("COMPLETE");

  const isAuthenticatedAdmin = adminUserId !== null && adminRole !== null;
  const allowedSections = isAuthenticatedAdmin ? getAdminSectionsForRole(adminRole) : [];

  async function loadInitialDataForRole(role: AdminRole, isActive: () => boolean): Promise<void> {
    if (canLoadAdminStats(role)) {
      const statsData = await callProxy<AdminStats>("admin/stats", "GET");
      if (!isActive()) return;
      setStats(statsData);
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
    if (!hasSessionCookie) {
      setCheckingSession(false);
      return;
    }
    let active = true;
    const isActive = () => active;
    async function rehydrate() {
      try {
        const me = await callProxy<{ id?: string } | null>("auth/me", "GET");
        const adminMe = await callProxy<{ role?: unknown } | null>("admin/me", "GET");
        const role = parseAdminRole(adminMe?.role);
        if (role === null) {
          throw new Error("Esta cuenta no tiene permisos administrativos.");
        }
        if (!isActive()) return;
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

  async function handleLogin(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    setLoadingAction("login");
    try {
      const payload = buildAdminLoginPayload(identifier, password);
      const data = await callProxy<AdminSessionIdentity & { user?: AdminSessionIdentity }>(
        "auth/login",
        "POST",
        payload,
      );
      let role: AdminRole | null = null;
      try {
        const adminMe = await callProxy<{ role?: unknown } | null>("admin/me", "GET");
        role = parseAdminRole(adminMe?.role);
      } catch {
        role = null;
      }
      if (role === null) {
        await callProxy<unknown>("auth/logout", "POST").catch(() => undefined);
        setAdminUserId(null);
        setAdminRole(null);
        setAdminSessionLabel(null);
        setActiveSection(null);
        setStats(null);
        setCases([]);
        setDsrList([]);
        setErrorMessage("Esta cuenta no tiene permisos administrativos.");
        return;
      }
      setAdminUserId(data.id ?? data.user?.id ?? "activo");
      setAdminRole(role);
      setAdminSessionLabel(formatAdminSessionLabel(data.user ?? data, identifier));
      setActiveSection(getInitialSectionForRole(role));
      setStats(null);
      setCases([]);
      setDsrList([]);
      setStatusMessage("Sesión administrativa iniciada.");
      try {
        await loadInitialDataForRole(role, () => true);
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : "No se pudieron cargar los datos iniciales.",
        );
      }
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
      setCases([]);
      setCaseId("");
      setStats(null);
      setCancelOrderId("");
      resetOrderCancel();
      setDsrList([]);
      setDsrId("");
      setStatusMessage("Sesión administrativa cerrada.");
      setLoadingAction(null);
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

  function renderSection(section: AdminSectionId) {
    if (!canAccessSection(adminRole, section)) {
      return null;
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
                  style={{ display: "flex", flexWrap: "wrap", alignItems: "center", gap: "8px" }}
                >
                  <span>{adminSessionLabel ?? "Sesión activa"}</span>
                  <span data-testid="admin-role-badge" className="adm-role-pill">
                    {adminRoleLabel(adminRole)}
                  </span>
                </div>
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

          {isAuthenticatedAdmin ? allowedSections.map((section) => renderSection(section)) : null}
        </main>
      </div>
    </div>
  );
}
