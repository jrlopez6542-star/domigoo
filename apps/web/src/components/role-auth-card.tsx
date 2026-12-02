"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { callProxy } from "@/lib/api-client";
import { buildLoginPayload } from "@/lib/contracts";
import {
  buildRegisterPayload,
  buildRegistrationDocumentsForRole,
  extractCurrentDocumentsFromError,
  findCurrentDocumentByKind,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  REGISTRATION_DOCS_LOAD_ERROR,
  REGISTRATION_REQUIRED_CONSENTS_MESSAGE,
  resolveRegistrationError,
  sanitizeUserFacingMessage,
  type CurrentLegalDocument,
} from "@/lib/legal-consents";
import {
  clearStoredActiveRole,
  getStoredActiveRole,
  setStoredActiveRole,
  type AccountRole,
} from "@/lib/role-session";

export type { AccountRole };

export type SessionUser = {
  id: string;
  email: string | null;
  phoneE164: string | null;
  status: string;
};

export function RoleAuthCard({
  accountRole,
  roleTitle,
  roleSubtitle,
  identifierPlaceholder,
  sessionUser,
  onAuthenticated,
  onLoggedOut,
}: {
  accountRole: AccountRole;
  roleTitle: string;
  roleSubtitle: string;
  identifierPlaceholder?: string;
  sessionUser: SessionUser | null;
  onAuthenticated: (user: SessionUser) => void;
  onLoggedOut: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [identifier, setIdentifier] = useState("");
  const [password, setPassword] = useState("");
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [internationalTransmissionAccepted, setInternationalTransmissionAccepted] = useState(false);
  const [sensitiveDataAccepted, setSensitiveDataAccepted] = useState(false);
  const [marketingAccepted, setMarketingAccepted] = useState(false);
  const [legalDocs, setLegalDocs] = useState<CurrentLegalDocument[]>([]);
  const [loadingLegalDocs, setLoadingLegalDocs] = useState(false);
  const [legalDocsError, setLegalDocsError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const loadCurrentLegalDocuments = useCallback(async () => {
    setLoadingLegalDocs(true);
    setLegalDocsError("");
    try {
      const response = await callProxy<{ documents?: CurrentLegalDocument[] }>(
        "legal-documents/current",
        "GET",
      );
      const docs = Array.isArray(response.documents) ? response.documents : [];
      const selection = buildRegistrationDocumentsForRole(accountRole, docs);
      if (!selection.ok) {
        setLegalDocs(docs);
        setLegalDocsError(REGISTRATION_DOCS_LOAD_ERROR);
        return false;
      }
      setLegalDocs(docs);
      return true;
    } catch {
      setLegalDocs([]);
      setLegalDocsError(REGISTRATION_DOCS_LOAD_ERROR);
      return false;
    } finally {
      setLoadingLegalDocs(false);
    }
  }, [accountRole]);

  useEffect(() => {
    if (typeof window !== "undefined") {
      const modo = new URLSearchParams(window.location.search).get("modo");
      if (modo === "registro") {
        setMode("register");
      } else if (modo === "login") {
        setMode("login");
      }
    }
    let active = true;
    callProxy<SessionUser>("auth/me", "GET")
      .then((user) => {
        if (active && user.id) {
          const storedRole = getStoredActiveRole();
          if (!storedRole || storedRole === accountRole) {
            setStoredActiveRole(accountRole);
            onAuthenticated(user);
          }
        }
      })
      .catch(() => {
        // Sin sesión previa; es esperado.
      })
      .finally(() => {
        if (active) {
          setCheckingSession(false);
        }
      });
    return () => {
      active = false;
    };
  }, [accountRole, onAuthenticated]);

  useEffect(() => {
    if (mode !== "register" || sessionUser !== null) {
      return;
    }
    void loadCurrentLegalDocuments();
  }, [mode, sessionUser, loadCurrentLegalDocuments]);

  const docsSelection = buildRegistrationDocumentsForRole(accountRole, legalDocs);
  const termsDoc = findCurrentDocumentByKind(legalDocs, "TERMS");
  const privacyDoc = findCurrentDocumentByKind(legalDocs, "PRIVACY_NOTICE");
  const sensitiveDoc = findCurrentDocumentByKind(legalDocs, "DOCUMENT_PROCESSING");
  const registerBlockedByLegalDocs =
    mode === "register" && (loadingLegalDocs || Boolean(legalDocsError) || !docsSelection.ok);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    if (mode === "register") {
      if (!docsSelection.ok) {
        setLegalDocsError(REGISTRATION_DOCS_LOAD_ERROR);
        return;
      }
      if (!termsAccepted || !privacyAccepted || !internationalTransmissionAccepted) {
        setErrorMessage(REGISTRATION_REQUIRED_CONSENTS_MESSAGE);
        return;
      }
      if (accountRole === "COURIER" && !sensitiveDataAccepted) {
        setErrorMessage(
          "Para registrarte como domiciliario debes autorizar el tratamiento de tus documentos de verificación.",
        );
        return;
      }
    }
    setLoading(true);
    try {
      const credentials = buildLoginPayload(identifier, password, "WEB");
      const endpoint = mode === "login" ? "auth/login" : "auth/register";
      const payload =
        mode === "register" && docsSelection.ok
          ? buildRegisterPayload({
              credentials,
              role: accountRole,
              termsAccepted,
              privacyAccepted,
              internationalTransmissionAccepted,
              sensitiveDataAccepted,
              marketingAccepted,
              documents: docsSelection.documents,
            })
          : credentials;
      const data = await callProxy<SessionUser>(endpoint, "POST", payload);
      setStoredActiveRole(accountRole);
      onAuthenticated(data);
      setPassword("");
      setStatusMessage(
        mode === "login"
          ? "Sesión iniciada correctamente."
          : "Cuenta creada y sesión iniciada correctamente.",
      );
    } catch (err) {
      if (mode === "register") {
        const resolved = resolveRegistrationError(err);
        if (resolved.shouldUncheckConsents) {
          setTermsAccepted(false);
          setPrivacyAccepted(false);
          setInternationalTransmissionAccepted(false);
          setSensitiveDataAccepted(false);
          setMarketingAccepted(false);
        }
        if (resolved.shouldRefetchCurrent) {
          const refreshed = await loadCurrentLegalDocuments();
          if (!refreshed) {
            const fallbackDocs = extractCurrentDocumentsFromError(err);
            if (fallbackDocs.length > 0) {
              setLegalDocs(fallbackDocs);
              if (buildRegistrationDocumentsForRole(accountRole, fallbackDocs).ok) {
                setLegalDocsError("");
              }
            }
          }
        }
        setErrorMessage(resolved.message);
      } else {
        setErrorMessage(
          sanitizeUserFacingMessage(
            err instanceof Error ? err.message : "",
            "No fue posible autenticar. Verifica tus datos e intenta de nuevo.",
          ),
        );
      }
    } finally {
      setLoading(false);
    }
  }

  async function handleLogout() {
    setErrorMessage("");
    setStatusMessage("");
    setLoading(true);
    try {
      await callProxy<unknown>("auth/logout", "POST");
    } catch {
      // Aunque falle la revocación remota, limpiamos estado local.
    } finally {
      clearStoredActiveRole();
      onLoggedOut();
      setMode("login");
      setLoading(false);
      setStatusMessage("Sesión cerrada.");
    }
  }

  return (
    <section className="dg-card" aria-labelledby="auth-card-title">
      <div
        style={{
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "12px",
          marginBottom: "12px",
        }}
      >
        <div>
          <h2 id="auth-card-title" style={{ marginBottom: "4px" }}>
            {roleTitle}
          </h2>
          <p className="dg-muted" style={{ margin: 0 }}>
            {roleSubtitle}
          </p>
        </div>
        {sessionUser ? (
          <span className="dg-pill" data-testid="session-badge">
            Sesión activa: {sessionUser.email ?? sessionUser.phoneE164 ?? sessionUser.id}
          </span>
        ) : null}
      </div>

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

      {checkingSession ? (
        <p className="dg-muted">Verificando sesión activa...</p>
      ) : sessionUser ? (
        <div className="dg-btn-row">
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            onClick={() => void handleLogout()}
            disabled={loading}
          >
            {loading ? "Cerrando sesión..." : "Cerrar sesión"}
          </button>
        </div>
      ) : (
        <>
          <div className="dg-tabs" role="tablist" aria-label="Modo de acceso">
            <button
              type="button"
              role="tab"
              data-testid="tab-login"
              aria-selected={mode === "login"}
              className="dg-tab"
              onClick={() => {
                setMode("login");
                setErrorMessage("");
              }}
            >
              Iniciar sesión
            </button>
            <button
              type="button"
              role="tab"
              data-testid="tab-register"
              aria-selected={mode === "register"}
              className="dg-tab"
              onClick={() => {
                setMode("register");
                setErrorMessage("");
              }}
            >
              Crear cuenta
            </button>
          </div>

          <form onSubmit={(e) => void handleSubmit(e)} className="dg-stack dg-auth-form">
            <div className="dg-grid-2">
              <label className="dg-field" htmlFor="auth-identifier">
                <span>Correo electrónico o celular (+57...)</span>
                <input
                  id="auth-identifier"
                  className="dg-input"
                  type="text"
                  autoComplete="username"
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value);
                  }}
                  placeholder={identifierPlaceholder ?? "correo@ejemplo.com o +573001234567"}
                  required
                />
              </label>

              <label className="dg-field" htmlFor="auth-password">
                <span>Contraseña (mínimo 12 caracteres)</span>
                <input
                  id="auth-password"
                  className="dg-input"
                  type="password"
                  autoComplete={mode === "login" ? "current-password" : "new-password"}
                  minLength={12}
                  maxLength={72}
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                  }}
                  placeholder="Tu contraseña"
                  required
                />
              </label>
            </div>

            {mode === "register" ? (
              <div className="dg-check-group" data-testid="register-consents">
                {legalDocsError ? (
                  <div
                    role="alert"
                    aria-live="polite"
                    className="dg-alert dg-alert--error"
                    data-testid="legal-docs-error"
                    style={{ margin: 0 }}
                  >
                    {legalDocsError}
                  </div>
                ) : null}

                <label className="dg-check-row">
                  <input
                    type="checkbox"
                    name="termsAccepted"
                    checked={termsAccepted}
                    onChange={(e) => {
                      setTermsAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    Acepto los{" "}
                    <Link href="/legal/terminos" className="dg-inline-link">
                      Términos y Condiciones
                    </Link>{" "}
                    de DOMIGOO. (Obligatorio)
                    {termsDoc ? (
                      <>
                        {" "}
                        <span className="dg-muted" data-testid="legal-version-terms">
                          Versión vigente: {termsDoc.version}
                        </span>
                      </>
                    ) : null}
                  </span>
                </label>

                <label className="dg-check-row">
                  <input
                    type="checkbox"
                    name="privacyAccepted"
                    checked={privacyAccepted}
                    onChange={(e) => {
                      setPrivacyAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    Autorizo el{" "}
                    <Link href="/legal/autorizacion" className="dg-inline-link">
                      Tratamiento de Datos Personales
                    </Link>{" "}
                    conforme a la{" "}
                    <Link href="/privacidad" className="dg-inline-link">
                      Política de Privacidad
                    </Link>
                    . (Obligatorio)
                    {privacyDoc ? (
                      <>
                        {" "}
                        <span className="dg-muted" data-testid="legal-version-privacy">
                          Versión vigente: {privacyDoc.version}
                        </span>
                      </>
                    ) : null}
                  </span>
                </label>

                <label className="dg-check-row">
                  <input
                    type="checkbox"
                    name="internationalTransmissionAccepted"
                    data-testid="consent-international-transmission"
                    checked={internationalTransmissionAccepted}
                    onChange={(e) => {
                      setInternationalTransmissionAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    {INTERNATIONAL_TRANSMISSION_CONSENT_LABEL} Detalle en la{" "}
                    <Link href="/legal/autorizacion" className="dg-inline-link">
                      Autorización de Tratamiento
                    </Link>
                    . (Obligatorio)
                  </span>
                </label>

                {accountRole === "COURIER" ? (
                  <label className="dg-check-row">
                    <input
                      type="checkbox"
                      name="sensitiveDataAccepted"
                      checked={sensitiveDataAccepted}
                      onChange={(e) => {
                        setSensitiveDataAccepted(e.target.checked);
                      }}
                    />
                    <span>
                      Autorizo el tratamiento de mis documentos de verificación para la verificación
                      de domiciliarios según los{" "}
                      <Link href="/legal/domiciliarios" className="dg-inline-link">
                        Términos de Domiciliarios
                      </Link>
                      . (Obligatorio)
                      {sensitiveDoc ? (
                        <>
                          {" "}
                          <span className="dg-muted" data-testid="legal-version-sensitive">
                            Versión vigente: {sensitiveDoc.version}
                          </span>
                        </>
                      ) : null}
                    </span>
                  </label>
                ) : null}

                <label className="dg-check-row">
                  <input
                    type="checkbox"
                    name="marketingAccepted"
                    checked={marketingAccepted}
                    onChange={(e) => {
                      setMarketingAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    Deseo recibir novedades y comunicaciones comerciales de DOMIGOO. (Opcional)
                  </span>
                </label>
              </div>
            ) : null}

            <div className="dg-btn-row">
              <button
                type="submit"
                className="dg-btn"
                disabled={loading || registerBlockedByLegalDocs}
              >
                {loading
                  ? mode === "login"
                    ? "Ingresando..."
                    : "Creando cuenta..."
                  : mode === "login"
                    ? "Ingresar"
                    : "Registrarme"}
              </button>
              {mode === "register" && legalDocsError ? (
                <button
                  type="button"
                  className="dg-btn dg-btn--secondary"
                  data-testid="retry-legal-docs"
                  onClick={() => void loadCurrentLegalDocuments()}
                  disabled={loadingLegalDocs}
                >
                  {loadingLegalDocs ? "Reintentando..." : "Reintentar"}
                </button>
              ) : null}
            </div>
          </form>
        </>
      )}
    </section>
  );
}
