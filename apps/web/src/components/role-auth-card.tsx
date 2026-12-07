"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { LegalReacceptance } from "@/components/legal-reacceptance";
import {
  legalReadLink,
  readPublishedLegalDocument,
  requiredPublicRegistrationKinds,
  termsKindForRole,
  type PublishedLegalDocument,
} from "@/lib/current-legal";
import { callProxy } from "@/lib/api-client";
import { buildLoginPayload } from "@/lib/contracts";
import {
  buildRegisterPayload,
  buildRegistrationDocumentsForRole,
  INTERNATIONAL_TRANSMISSION_CONSENT_LABEL,
  REGISTRATION_DOCS_LOAD_ERROR,
  REGISTRATION_REQUIRED_CONSENTS_MESSAGE,
  resolveRegistrationError,
  sanitizeUserFacingMessage,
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
  mustChangePassword?: boolean;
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
  const [legalDocs, setLegalDocs] = useState<PublishedLegalDocument[]>([]);
  const [loadingLegalDocs, setLoadingLegalDocs] = useState(false);
  const [legalDocsError, setLegalDocsError] = useState("");
  const [loading, setLoading] = useState(false);
  const [checkingSession, setCheckingSession] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [statusMessage, setStatusMessage] = useState("");

  const loadCurrentLegalDocuments = useCallback(async () => {
    setTermsAccepted(false);
    setPrivacyAccepted(false);
    setInternationalTransmissionAccepted(false);
    setSensitiveDataAccepted(false);
    setLoadingLegalDocs(true);
    setLegalDocsError("");
    try {
      const docs = await Promise.all(
        requiredPublicRegistrationKinds(accountRole).map(async (kind) => {
          const response = await callProxy<unknown>(`legal-documents/current/${kind}`, "GET");
          const current = readPublishedLegalDocument(response, kind);
          if (!current) throw new Error(REGISTRATION_DOCS_LOAD_ERROR);
          return current;
        }),
      );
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
  const termsDoc = legalDocs.find((doc) => doc.kind === termsKindForRole(accountRole));
  const privacyDoc = legalDocs.find((doc) => doc.kind === "DATA_PROCESSING_AUTH");
  const sensitiveDoc = legalDocs.find((doc) => doc.kind === "DOCUMENT_PROCESSING");
  const registerBlockedByLegalDocs =
    mode === "register" && (loadingLegalDocs || Boolean(legalDocsError) || !docsSelection.ok);

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMessage("");
    setStatusMessage("");
    if (mode === "register") {
      if (registerBlockedByLegalDocs || !docsSelection.ok) {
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
        }
        if (resolved.shouldRefetchCurrent) {
          await loadCurrentLegalDocuments();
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
        <>
          <LegalReacceptance key={`${sessionUser.id}-${accountRole}`} role={accountRole} />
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
        </>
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
                    disabled={registerBlockedByLegalDocs || loading}
                    onChange={(e) => {
                      setTermsAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    Acepto los{" "}
                    <Link
                      href={
                        termsDoc
                          ? legalReadLink(termsDoc)
                          : accountRole === "COURIER"
                            ? "/legal/domiciliarios"
                            : accountRole === "RESTAURANT"
                              ? "/legal/restaurantes"
                              : "/legal/terminos"
                      }
                      className="dg-inline-link"
                    >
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
                    disabled={registerBlockedByLegalDocs || loading}
                    onChange={(e) => {
                      setPrivacyAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    Autorizo el{" "}
                    <Link
                      href={privacyDoc ? legalReadLink(privacyDoc) : "/legal/autorizacion"}
                      className="dg-inline-link"
                    >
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
                    disabled={registerBlockedByLegalDocs || loading}
                    onChange={(e) => {
                      setInternationalTransmissionAccepted(e.target.checked);
                    }}
                  />
                  <span>
                    {INTERNATIONAL_TRANSMISSION_CONSENT_LABEL} Detalle en la{" "}
                    <Link
                      href={privacyDoc ? legalReadLink(privacyDoc) : "/legal/autorizacion"}
                      className="dg-inline-link"
                    >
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
                      disabled={registerBlockedByLegalDocs || loading}
                      onChange={(e) => {
                        setSensitiveDataAccepted(e.target.checked);
                      }}
                    />
                    <span>
                      Autorizo el tratamiento de mis documentos de verificación para la verificación
                      de domiciliarios según los{" "}
                      <Link
                        href={sensitiveDoc ? legalReadLink(sensitiveDoc) : "/legal/verificacion"}
                        className="dg-inline-link"
                      >
                        Tratamiento de documentos de verificación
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
