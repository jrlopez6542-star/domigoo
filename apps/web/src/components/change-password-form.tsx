"use client";

import { useState, type FormEvent } from "react";
import { callProxy } from "@/lib/api-client";
import {
  CHANGE_PASSWORD_MAX_LENGTH,
  CHANGE_PASSWORD_MIN_LENGTH,
  validateChangePasswordFields,
} from "@/lib/password-change";
import type { SessionUser } from "./role-auth-card";

export function ChangePasswordForm({
  mode,
  onSuccess,
}: {
  mode: "forced" | "voluntary";
  onSuccess?: () => void;
}) {
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [successMessage, setSuccessMessage] = useState("");

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (submitting) {
      return;
    }
    setErrorMessage("");
    setSuccessMessage("");

    const validated = validateChangePasswordFields({
      currentPassword,
      newPassword,
      confirmPassword,
    });
    if (!validated.ok) {
      setErrorMessage(validated.message);
      return;
    }

    setSubmitting(true);
    try {
      await callProxy<{ ok: boolean; mustChangePassword: boolean }>(
        "auth/change-password",
        "POST",
        validated.payload,
      );
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setShowCurrent(false);
      setShowNew(false);
      setShowConfirm(false);
      setSuccessMessage("Contraseña actualizada correctamente.");
      onSuccess?.();
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "No se pudo cambiar la contraseña. Intenta de nuevo.",
      );
    } finally {
      setSubmitting(false);
    }
  }

  const idPrefix = mode === "forced" ? "forced-pwd" : "account-pwd";

  return (
    <form
      className="dg-stack"
      data-testid={
        mode === "forced" ? "forced-change-password-form" : "voluntary-change-password-form"
      }
      onSubmit={(e) => {
        void handleSubmit(e);
      }}
    >
      {successMessage ? (
        <div
          role="status"
          aria-live="polite"
          className="dg-alert dg-alert--success"
          data-testid="change-password-success"
          style={{ marginBottom: 0 }}
        >
          {successMessage}
        </div>
      ) : null}

      {errorMessage ? (
        <div
          role="alert"
          aria-live="polite"
          className="dg-alert dg-alert--error"
          data-testid="change-password-error"
          style={{ marginBottom: 0 }}
        >
          {errorMessage}
        </div>
      ) : null}

      <div className="dg-field">
        <label htmlFor={`${idPrefix}-current`}>Contraseña actual</label>
        <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
          <input
            id={`${idPrefix}-current`}
            name="currentPassword"
            className="dg-input"
            style={{ flex: "1 1 0", minWidth: 0 }}
            type={showCurrent ? "text" : "password"}
            value={currentPassword}
            onChange={(e) => {
              setCurrentPassword(e.target.value);
              if (errorMessage) setErrorMessage("");
            }}
            autoComplete="current-password"
            maxLength={CHANGE_PASSWORD_MAX_LENGTH}
            required
          />
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
            aria-pressed={showCurrent}
            aria-label={showCurrent ? "Ocultar contraseña actual" : "Mostrar contraseña actual"}
            onClick={() => {
              setShowCurrent((v) => !v);
            }}
          >
            {showCurrent ? "Ocultar" : "Mostrar"}
          </button>
        </div>
      </div>

      <div className="dg-field">
        <label htmlFor={`${idPrefix}-new`}>Nueva contraseña (mínimo 12 caracteres)</label>
        <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
          <input
            id={`${idPrefix}-new`}
            name="newPassword"
            className="dg-input"
            style={{ flex: "1 1 0", minWidth: 0 }}
            type={showNew ? "text" : "password"}
            value={newPassword}
            onChange={(e) => {
              setNewPassword(e.target.value);
              if (errorMessage) setErrorMessage("");
            }}
            autoComplete="new-password"
            minLength={CHANGE_PASSWORD_MIN_LENGTH}
            maxLength={CHANGE_PASSWORD_MAX_LENGTH}
            required
          />
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
            aria-pressed={showNew}
            aria-label={showNew ? "Ocultar nueva contraseña" : "Mostrar nueva contraseña"}
            onClick={() => {
              setShowNew((v) => !v);
            }}
          >
            {showNew ? "Ocultar" : "Mostrar"}
          </button>
        </div>
      </div>

      <div className="dg-field">
        <label htmlFor={`${idPrefix}-confirm`}>Confirmar nueva contraseña</label>
        <div style={{ display: "flex", gap: "8px", alignItems: "stretch" }}>
          <input
            id={`${idPrefix}-confirm`}
            name="confirmPassword"
            className="dg-input"
            style={{ flex: "1 1 0", minWidth: 0 }}
            type={showConfirm ? "text" : "password"}
            value={confirmPassword}
            onChange={(e) => {
              setConfirmPassword(e.target.value);
              if (errorMessage) setErrorMessage("");
            }}
            autoComplete="new-password"
            minLength={CHANGE_PASSWORD_MIN_LENGTH}
            maxLength={CHANGE_PASSWORD_MAX_LENGTH}
            required
          />
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            style={{ minWidth: "44px", minHeight: "44px", flexShrink: 0 }}
            aria-pressed={showConfirm}
            aria-label={
              showConfirm
                ? "Ocultar confirmación de contraseña"
                : "Mostrar confirmación de contraseña"
            }
            onClick={() => {
              setShowConfirm((v) => !v);
            }}
          >
            {showConfirm ? "Ocultar" : "Mostrar"}
          </button>
        </div>
      </div>

      <div className="dg-btn-row">
        <button
          type="submit"
          className="dg-btn dg-btn--primary"
          data-testid="change-password-submit-btn"
          disabled={submitting}
        >
          {submitting ? "Guardando..." : "Guardar nueva contraseña"}
        </button>
      </div>
    </form>
  );
}

export function ForceChangePasswordScreen({
  roleTitle,
  sessionUser,
  onCompleted,
  onLogout,
  loggingOut = false,
}: {
  roleTitle: string;
  sessionUser: SessionUser;
  onCompleted: () => void;
  onLogout: () => void;
  loggingOut?: boolean;
}) {
  return (
    <div className="dg-page" data-testid="force-change-password-screen">
      <div className="dg-card dg-stack" style={{ maxWidth: "560px", margin: "0 auto" }}>
        <span className="dg-badge">{roleTitle}</span>
        <h1 style={{ margin: "4px 0 6px" }}>Cambia tu contraseña</h1>
        <p className="dg-muted" style={{ margin: 0 }}>
          Tu cuenta ({sessionUser.email ?? sessionUser.phoneE164 ?? "sesión activa"}) tiene un
          cambio de contraseña pendiente. Elige una contraseña nueva de al menos 12 caracteres para
          continuar.
        </p>

        <ChangePasswordForm mode="forced" onSuccess={onCompleted} />

        <div className="dg-btn-row" style={{ marginTop: "8px" }}>
          <button
            type="button"
            className="dg-btn dg-btn--secondary"
            onClick={onLogout}
            disabled={loggingOut}
          >
            {loggingOut ? "Cerrando sesión..." : "Cerrar sesión"}
          </button>
        </div>
      </div>
    </div>
  );
}
