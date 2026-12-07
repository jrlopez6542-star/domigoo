"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { Bike, Camera, CheckCircle2, Eye, FileUp, Lock, ShieldCheck, X } from "lucide-react";
import { callProxy, ProxyError } from "@/lib/api-client";
import {
  canSubmitVerification,
  COURIER_DOC_CONSENT_REQUIRED_MESSAGE,
  COURIER_ELECTRIC_CATEGORY_OPTIONS,
  COURIER_VEHICLE_LOCKED_MESSAGE,
  COURIER_VEHICLE_OPTIONS,
  countUploadedRequiredDocuments,
  courierDocumentStatusLabel,
  courierVehicleTypeLabel,
  describeVerificationSubmitOutcome,
  DOCUMENT_FILE_ACCEPT,
  isMissingDocumentStorageConsentError,
  isVehicleLockedApiError,
  mapCourierOnboardingApiError,
  normalizeUploadedDocumentStatus,
  requiredDocumentsForVehicle,
  validateCourierDocumentFile,
  validateVehicleForm,
  type CourierDocumentType,
  type CourierVehicleType,
  type SavedCourierVehicle,
  type UploadedCourierDocument,
  type VerificationSubmitOutcome,
  type VerificationSubmitResponse,
} from "@/lib/courier-onboarding";
import {
  findCurrentDocumentByKind,
  LEGAL_DOCUMENT_LABELS,
  type CurrentLegalDocument,
} from "@/lib/legal-consents";

export type CourierOnboardingStepsProps = {
  sessionActive: boolean;
  courierId: string;
  courierStatus: string;
  onProfileRefresh: () => Promise<void>;
  onStatusMessage: (message: string) => void;
};

type DocumentPreviewState = {
  docType: CourierDocumentType;
  label: string;
  mimeType: string;
  objectUrl: string;
};

const TOUCH_BTN_STYLE = {
  minHeight: "44px",
  minWidth: "44px",
  maxWidth: "100%",
} as const;

export function CourierOnboardingSteps({
  sessionActive,
  courierId,
  courierStatus,
  onProfileRefresh,
  onStatusMessage,
}: CourierOnboardingStepsProps) {
  // Paso 1: Mi vehículo
  const [vehicleType, setVehicleType] = useState<CourierVehicleType>("MOTORCYCLE");
  const [declaredElectricCategory, setDeclaredElectricCategory] = useState("");
  const [plate, setPlate] = useState("");
  const [soatExpiresOn, setSoatExpiresOn] = useState("");
  const [techExpiresOn, setTechExpiresOn] = useState("");
  const [savedVehicle, setSavedVehicle] = useState<SavedCourierVehicle | null>(null);
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [vehicleError, setVehicleError] = useState("");
  const [vehicleSuccess, setVehicleSuccess] = useState("");
  const [vehicleLockedMessage, setVehicleLockedMessage] = useState<string | null>(null);

  // Paso 2: Consentimiento DOCUMENT_STORAGE + Mis documentos
  const [docConsentLoading, setDocConsentLoading] = useState(false);
  const [docConsentActive, setDocConsentActive] = useState<boolean | null>(null);
  const [docLegalDoc, setDocLegalDoc] = useState<CurrentLegalDocument | null>(null);
  const [docConsentChecked, setDocConsentChecked] = useState(false);
  const [grantingDocConsent, setGrantingDocConsent] = useState(false);
  const [docConsentError, setDocConsentError] = useState("");

  const [documents, setDocuments] = useState<
    Partial<Record<CourierDocumentType, UploadedCourierDocument>>
  >({});
  const [declaredExpiries, setDeclaredExpiries] = useState<
    Partial<Record<CourierDocumentType, string>>
  >({});
  const [uploadingDocType, setUploadingDocType] = useState<CourierDocumentType | null>(null);
  const [docErrors, setDocErrors] = useState<Partial<Record<CourierDocumentType, string>>>({});
  const [previewLoadingType, setPreviewLoadingType] = useState<CourierDocumentType | null>(null);
  const [preview, setPreview] = useState<DocumentPreviewState | null>(null);

  // Paso 3: Enviar a verificación
  const [submittingVerification, setSubmittingVerification] = useState(false);
  const [verificationError, setVerificationError] = useState("");
  const [verificationOutcome, setVerificationOutcome] = useState<VerificationSubmitOutcome | null>(
    null,
  );

  const previewUrlRef = useRef<string | null>(null);

  const clearPreview = useCallback(() => {
    if (previewUrlRef.current) {
      URL.revokeObjectURL(previewUrlRef.current);
      previewUrlRef.current = null;
    }
    setPreview(null);
  }, []);

  useEffect(() => {
    return () => {
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
        previewUrlRef.current = null;
      }
    };
  }, []);

  const loadDocumentLegalMeta = useCallback(async (): Promise<CurrentLegalDocument | null> => {
    try {
      const data = await callProxy<{ documents?: CurrentLegalDocument[] }>(
        "legal-documents/current",
        "GET",
      );
      const found = findCurrentDocumentByKind(data.documents, "DOCUMENT_PROCESSING");
      setDocLegalDoc(found);
      return found;
    } catch {
      setDocLegalDoc(null);
      return null;
    }
  }, []);

  const loadDocConsentStatus = useCallback(async () => {
    setDocConsentLoading(true);
    try {
      const data = await callProxy<{ active?: boolean }>(
        "consents/current?purpose=DOCUMENT_STORAGE",
        "GET",
      );
      if (typeof data.active === "boolean") {
        setDocConsentActive(data.active);
        if (!data.active) {
          void loadDocumentLegalMeta();
        }
      } else {
        setDocConsentActive(true);
      }
    } catch {
      // Si el entorno no tiene el endpoint simulado, no bloqueamos hasta que la API responda 422.
      setDocConsentActive(true);
    } finally {
      setDocConsentLoading(false);
    }
  }, [loadDocumentLegalMeta]);

  useEffect(() => {
    if (!sessionActive) {
      return;
    }
    void loadDocConsentStatus();
  }, [sessionActive, loadDocConsentStatus]);

  const isVehicleLocked = courierStatus === "APPROVED" || vehicleLockedMessage !== null;
  const activeVehicleType = savedVehicle?.type ?? vehicleType;
  const requiredSpecs = requiredDocumentsForVehicle(activeVehicleType);
  const docProgress = countUploadedRequiredDocuments(activeVehicleType, documents);
  const submitReady = canSubmitVerification({
    courierId,
    vehicleSaved: savedVehicle !== null,
    vehicleType: activeVehicleType,
    documents,
  });

  async function handleSaveVehicle(e: FormEvent) {
    e.preventDefault();
    setVehicleError("");
    setVehicleSuccess("");
    if (!courierId) {
      setVehicleError("Primero guarda tus datos básicos de perfil arriba.");
      return;
    }
    const check = validateVehicleForm({
      type: vehicleType,
      declaredElectricCategory,
      plate,
      soatExpiresOn,
      techExpiresOn,
    });
    if (!check.ok) {
      setVehicleError(check.message);
      return;
    }

    setSavingVehicle(true);
    try {
      const saved = await callProxy<{
        id: string;
        type: CourierVehicleType;
        plate: string | null;
        status: "ACTIVE";
      }>("couriers/me/vehicle", "POST", check.payload);
      setSavedVehicle({
        id: saved.id,
        type: saved.type,
        plate: saved.plate,
        status: saved.status,
        soatExpiresOn: saved.type === "MOTORCYCLE" ? soatExpiresOn : null,
        techExpiresOn: saved.type === "MOTORCYCLE" ? techExpiresOn : null,
      });
      setVehicleType(saved.type);
      if (saved.type !== "MOTORCYCLE") {
        setPlate("");
        setSoatExpiresOn("");
        setTechExpiresOn("");
      } else if (saved.plate) {
        setPlate(saved.plate);
      }
      const summary =
        saved.type === "MOTORCYCLE" && saved.plate
          ? `Vehículo guardado: ${courierVehicleTypeLabel(saved.type)} (${saved.plate}).`
          : saved.type === "ELECTRIC"
            ? "Categoría guardada para revisión. El vehículo eléctrico no quedó habilitado para repartir."
            : `Vehículo guardado: ${courierVehicleTypeLabel(saved.type)}.`;
      setVehicleSuccess(summary);
      onStatusMessage(summary);
    } catch (err) {
      if (isVehicleLockedApiError(err)) {
        const lockedMsg = mapCourierOnboardingApiError(err, COURIER_VEHICLE_LOCKED_MESSAGE);
        setVehicleLockedMessage(lockedMsg);
        setVehicleError(lockedMsg);
      } else {
        setVehicleError(
          mapCourierOnboardingApiError(
            err,
            "No pudimos guardar tu vehículo. Revisa los datos e intenta de nuevo.",
          ),
        );
      }
    } finally {
      setSavingVehicle(false);
    }
  }

  async function handleGrantDocConsent() {
    setDocConsentError("");
    if (!docConsentChecked) {
      setDocConsentError(
        "Marca la casilla de autorización de tratamiento de documentos antes de continuar.",
      );
      return;
    }
    setGrantingDocConsent(true);
    try {
      let currentDoc = docLegalDoc;
      if (!currentDoc?.id) {
        currentDoc = await loadDocumentLegalMeta();
      }
      if (!currentDoc?.id) {
        setDocConsentError(
          "No pudimos cargar el documento vigente de autorización. Intenta de nuevo.",
        );
        return;
      }
      await callProxy<{ id: string }>("consents", "POST", {
        legalDocumentId: currentDoc.id,
        purpose: "DOCUMENT_STORAGE",
        channel: "WEB",
      });
      setDocConsentActive(true);
      setDocConsentChecked(false);
      onStatusMessage("Autorización de tratamiento de documentos registrada.");
    } catch (err) {
      setDocConsentError(
        mapCourierOnboardingApiError(
          err,
          "No pudimos registrar la autorización de documentos. Intenta de nuevo.",
        ),
      );
    } finally {
      setGrantingDocConsent(false);
    }
  }

  async function handleFileChange(docType: CourierDocumentType, e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    // Limpiar el input para permitir volver a seleccionar el mismo archivo tras un error.
    e.target.value = "";
    if (!file) {
      return;
    }
    setDocErrors((prev) => ({ ...prev, [docType]: "" }));

    if (!courierId) {
      setDocErrors((prev) => ({
        ...prev,
        [docType]: "Primero guarda tus datos básicos de perfil arriba.",
      }));
      return;
    }

    const validation = validateCourierDocumentFile(file);
    if (!validation.ok) {
      setDocErrors((prev) => ({ ...prev, [docType]: validation.message }));
      return;
    }

    setUploadingDocType(docType);
    try {
      const formData = new FormData();
      formData.append("type", docType);
      const declaredExpiry = declaredExpiries[docType]?.trim();
      if (declaredExpiry) {
        formData.append("declaredExpiresOn", declaredExpiry);
      }
      formData.append("file", file, file.name);

      const response = await fetch("/api/proxy/couriers/me/documents", {
        method: "POST",
        body: formData,
      });

      const text = await response.text();
      let parsed: Record<string, unknown> = {};
      if (text) {
        try {
          parsed = JSON.parse(text) as Record<string, unknown>;
        } catch {
          parsed = { message: text };
        }
      }
      if (!response.ok) {
        const message =
          typeof parsed["message"] === "string"
            ? parsed["message"]
            : `Error ${String(response.status)}`;
        const code = typeof parsed["code"] === "string" ? parsed["code"] : undefined;
        throw new ProxyError(message, response.status, code, parsed);
      }

      const id = typeof parsed["id"] === "string" ? parsed["id"] : "";
      const mimeType =
        typeof parsed["mimeType"] === "string" ? parsed["mimeType"] : validation.mimeType;
      const byteSize = typeof parsed["byteSize"] === "number" ? parsed["byteSize"] : file.size;
      const status = normalizeUploadedDocumentStatus(parsed["status"]);

      setDocuments((prev) => ({
        ...prev,
        [docType]: {
          id,
          type: docType,
          status,
          mimeType,
          byteSize,
          declaredExpiresOn: declaredExpiry || null,
          fileName: file.name,
        },
      }));
      onStatusMessage("Documento subido correctamente.");
    } catch (err) {
      if (isMissingDocumentStorageConsentError(err)) {
        setDocConsentActive(false);
        void loadDocumentLegalMeta();
      }
      setDocErrors((prev) => ({
        ...prev,
        [docType]: mapCourierOnboardingApiError(
          err,
          "No pudimos subir el archivo. Intenta de nuevo.",
        ),
      }));
    } finally {
      setUploadingDocType(null);
    }
  }

  async function handlePreviewDocument(doc: UploadedCourierDocument, label: string) {
    if (!doc.id) {
      return;
    }
    setDocErrors((prev) => ({ ...prev, [doc.type]: "" }));
    setPreviewLoadingType(doc.type);
    try {
      const response = await fetch(
        `/api/proxy/couriers/me/documents/${encodeURIComponent(doc.id)}`,
        {
          method: "GET",
        },
      );
      if (!response.ok) {
        throw new ProxyError("No pudimos abrir el archivo.", response.status);
      }
      const blob = await response.blob();
      const mimeType = response.headers.get("content-type") || doc.mimeType || blob.type;
      if (previewUrlRef.current) {
        URL.revokeObjectURL(previewUrlRef.current);
      }
      const objectUrl = URL.createObjectURL(blob);
      previewUrlRef.current = objectUrl;
      setPreview({
        docType: doc.type,
        label,
        mimeType,
        objectUrl,
      });
    } catch (err) {
      setDocErrors((prev) => ({
        ...prev,
        [doc.type]: mapCourierOnboardingApiError(
          err,
          "No pudimos abrir la vista previa del documento.",
        ),
      }));
    } finally {
      setPreviewLoadingType(null);
    }
  }

  async function handleSubmitVerification() {
    setVerificationError("");
    setVerificationOutcome(null);
    setSubmittingVerification(true);
    try {
      const result = await callProxy<VerificationSubmitResponse>(
        "couriers/me/verification-cases",
        "POST",
        {},
      );
      const outcome = describeVerificationSubmitOutcome(result, activeVehicleType);
      setVerificationOutcome(outcome);
      await onProfileRefresh();
      onStatusMessage(outcome.message);
    } catch (err) {
      setVerificationError(
        mapCourierOnboardingApiError(
          err,
          "No pudimos enviar tu solicitud a verificación. Intenta de nuevo.",
        ),
      );
    } finally {
      setSubmittingVerification(false);
    }
  }

  return (
    <div className="dg-stack" data-testid="courier-onboarding-steps">
      {/* PASO 1: MI VEHÍCULO */}
      <section
        className="dg-card dg-stack"
        aria-labelledby="courier-vehicle-title"
        data-testid="courier-vehicle-section"
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <Bike size={20} aria-hidden="true" />
          <h2 id="courier-vehicle-title" style={{ margin: 0 }}>
            Paso 1 · Mi vehículo
          </h2>
          {savedVehicle ? (
            <span className="dg-pill" data-testid="courier-vehicle-saved-pill">
              {courierVehicleTypeLabel(savedVehicle.type)}
              {savedVehicle.plate ? ` · ${savedVehicle.plate}` : ""}
            </span>
          ) : null}
        </div>

        {isVehicleLocked ? (
          <div
            className="dg-alert dg-alert--info"
            data-testid="courier-vehicle-locked-notice"
            style={{ margin: 0, display: "flex", alignItems: "flex-start", gap: "8px" }}
          >
            <Lock size={18} aria-hidden="true" style={{ flexShrink: 0, marginTop: "2px" }} />
            <span style={{ overflowWrap: "anywhere" }}>
              {vehicleLockedMessage ?? COURIER_VEHICLE_LOCKED_MESSAGE}
            </span>
          </div>
        ) : (
          <form
            onSubmit={(e) => {
              void handleSaveVehicle(e);
            }}
            className="dg-stack"
            data-testid="courier-vehicle-form"
          >
            <p className="dg-muted" style={{ margin: 0 }}>
              Elige el tipo de vehículo con el que harás domicilios. Los documentos requeridos se
              ajustan automáticamente según tu elección.
            </p>

            <div
              role="radiogroup"
              aria-label="Tipo de vehículo"
              className="dg-stack"
              style={{ gap: "8px" }}
            >
              {COURIER_VEHICLE_OPTIONS.map((option) => {
                const selected = vehicleType === option.type;
                return (
                  <label
                    key={option.type}
                    data-testid={`courier-vehicle-option-${option.type}`}
                    style={{
                      display: "flex",
                      alignItems: "flex-start",
                      gap: "10px",
                      minHeight: "48px",
                      padding: "10px 12px",
                      borderRadius: "12px",
                      border: selected
                        ? "2px solid var(--domigoo-turquoise, #79D5D0)"
                        : "1px solid var(--dg-border)",
                      background: selected
                        ? "rgba(121, 213, 208, 0.12)"
                        : "var(--dg-surface-muted)",
                      cursor: "pointer",
                    }}
                  >
                    <input
                      type="radio"
                      name="courierVehicleType"
                      value={option.type}
                      checked={selected}
                      onChange={() => {
                        setVehicleType(option.type);
                        setVehicleError("");
                        setVehicleSuccess("");
                      }}
                      style={{ marginTop: "4px", width: "20px", height: "20px", flexShrink: 0 }}
                    />
                    <span style={{ minWidth: 0, overflowWrap: "anywhere" }}>
                      <strong style={{ display: "block" }}>{option.label}</strong>
                      <span className="dg-muted" style={{ fontSize: "0.875rem" }}>
                        {option.helper}
                      </span>
                    </span>
                  </label>
                );
              })}
            </div>

            {vehicleType === "ELECTRIC" ? (
              <label className="dg-field" htmlFor="courier-electric-category">
                <span>Categoría eléctrica declarada</span>
                <select
                  id="courier-electric-category"
                  className="dg-input"
                  value={declaredElectricCategory}
                  onChange={(e) => {
                    setDeclaredElectricCategory(e.target.value);
                    setVehicleSuccess("");
                    setVehicleError("");
                  }}
                >
                  <option value="">Elige una categoría</option>
                  {COURIER_ELECTRIC_CATEGORY_OPTIONS.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <span className="dg-muted">
                  Declarar una categoría no sustituye los requisitos de tránsito ni habilita
                  ofertas.
                </span>
              </label>
            ) : null}

            {vehicleType === "MOTORCYCLE" ? (
              <div className="dg-grid-2" data-testid="courier-motorcycle-fields">
                <label className="dg-field" htmlFor="courier-vehicle-plate">
                  <span>Placa de la moto</span>
                  <input
                    id="courier-vehicle-plate"
                    data-testid="courier-vehicle-plate-input"
                    className="dg-input"
                    type="text"
                    value={plate}
                    onChange={(e) => {
                      setPlate(e.target.value);
                    }}
                    placeholder="Ej.: ABC12D"
                    maxLength={10}
                    autoCapitalize="characters"
                    required
                  />
                  <span className="dg-muted" style={{ fontSize: "0.8rem" }}>
                    5 o 6 caracteres sin espacios (ej.: ABC12D).
                  </span>
                </label>

                <label className="dg-field" htmlFor="courier-vehicle-soat">
                  <span>Vencimiento del SOAT</span>
                  <input
                    id="courier-vehicle-soat"
                    data-testid="courier-vehicle-soat-input"
                    className="dg-input"
                    type="date"
                    value={soatExpiresOn}
                    onChange={(e) => {
                      setSoatExpiresOn(e.target.value);
                    }}
                    required
                  />
                  <span className="dg-muted" style={{ fontSize: "0.8rem" }}>
                    Fecha vigente posterior a hoy (ej.: 2027-06-15).
                  </span>
                </label>

                <label className="dg-field" htmlFor="courier-vehicle-tech">
                  <span>Vencimiento técnico-mecánica</span>
                  <input
                    id="courier-vehicle-tech"
                    data-testid="courier-vehicle-tech-input"
                    className="dg-input"
                    type="date"
                    value={techExpiresOn}
                    onChange={(e) => {
                      setTechExpiresOn(e.target.value);
                    }}
                    required
                  />
                  <span className="dg-muted" style={{ fontSize: "0.8rem" }}>
                    Fecha vigente posterior a hoy (ej.: 2027-06-15).
                  </span>
                </label>
              </div>
            ) : null}

            {vehicleError ? (
              <div
                role="alert"
                className="dg-alert dg-alert--error"
                data-testid="courier-vehicle-error"
                style={{ margin: 0, overflowWrap: "anywhere" }}
              >
                {vehicleError}
              </div>
            ) : null}

            {vehicleSuccess ? (
              <div
                role="status"
                aria-live="polite"
                className="dg-alert dg-alert--success"
                data-testid="courier-vehicle-success"
                style={{ margin: 0, overflowWrap: "anywhere" }}
              >
                {vehicleSuccess}
              </div>
            ) : null}

            <div className="dg-btn-row">
              <button
                type="submit"
                className="dg-btn"
                data-testid="courier-save-vehicle-btn"
                style={TOUCH_BTN_STYLE}
                disabled={!sessionActive || savingVehicle}
              >
                {savingVehicle ? "Guardando vehículo..." : "Guardar vehículo"}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* PASO 2: MIS DOCUMENTOS */}
      <section
        className="dg-card dg-stack"
        aria-labelledby="courier-documents-title"
        data-testid="courier-documents-section"
      >
        <div
          style={{
            display: "flex",
            justifyContent: "space-between",
            alignItems: "center",
            gap: "10px",
            flexWrap: "wrap",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
            <FileUp size={20} aria-hidden="true" />
            <h2 id="courier-documents-title" style={{ margin: 0 }}>
              Paso 2 · Mis documentos
            </h2>
          </div>
          <span className="dg-pill" data-testid="courier-documents-progress">
            {docProgress.uploaded} de {docProgress.total} subidos
          </span>
        </div>

        <p className="dg-muted" style={{ margin: 0 }}>
          Documentos para <strong>{courierVehicleTypeLabel(activeVehicleType)}</strong>. Formatos
          permitidos: JPEG, PNG o PDF (máximo 10 MB por archivo).
        </p>

        {/* Consentimiento DOCUMENT_STORAGE reutilizando el documento legal vigente */}
        {docConsentLoading ? (
          <p className="dg-muted" style={{ margin: 0 }}>
            Verificando autorización de documentos...
          </p>
        ) : docConsentActive === false ? (
          <div
            className="dg-stack"
            data-testid="courier-doc-consent-card"
            style={{
              gap: "10px",
              padding: "12px",
              borderRadius: "12px",
              border: "1px solid var(--dg-border)",
              background: "var(--dg-surface-muted)",
            }}
          >
            <div className="dg-alert dg-alert--info" style={{ margin: 0 }}>
              {COURIER_DOC_CONSENT_REQUIRED_MESSAGE}
            </div>
            <label
              style={{
                display: "flex",
                alignItems: "flex-start",
                gap: "10px",
                minHeight: "44px",
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                data-testid="courier-doc-consent-checkbox"
                checked={docConsentChecked}
                onChange={(e) => {
                  setDocConsentChecked(e.target.checked);
                  if (docConsentError) {
                    setDocConsentError("");
                  }
                }}
                style={{ width: "22px", height: "22px", marginTop: "2px", flexShrink: 0 }}
              />
              <span style={{ overflowWrap: "anywhere" }}>
                Acepto el{" "}
                <Link href="/legal/autorizacion" target="_blank" rel="noopener noreferrer">
                  {LEGAL_DOCUMENT_LABELS["DOCUMENT_PROCESSING"]}
                </Link>
                {docLegalDoc?.version ? ` (versión ${docLegalDoc.version})` : ""}.
              </span>
            </label>
            {docConsentError ? (
              <div
                role="alert"
                className="dg-alert dg-alert--error"
                data-testid="courier-doc-consent-error"
                style={{ margin: 0 }}
              >
                {docConsentError}
              </div>
            ) : null}
            <div className="dg-btn-row">
              <button
                type="button"
                className="dg-btn"
                data-testid="courier-doc-consent-accept-btn"
                style={TOUCH_BTN_STYLE}
                disabled={grantingDocConsent}
                onClick={() => {
                  void handleGrantDocConsent();
                }}
              >
                <ShieldCheck size={18} aria-hidden="true" />
                <span>
                  {grantingDocConsent ? "Registrando autorización..." : "Aceptar y continuar"}
                </span>
              </button>
            </div>
          </div>
        ) : null}

        <div className="dg-stack" style={{ gap: "12px" }}>
          {requiredSpecs.map((spec) => {
            const uploaded = documents[spec.type];
            const statusText = courierDocumentStatusLabel(uploaded?.status ?? "MISSING");
            const isUploading = uploadingDocType === spec.type;
            const isPreviewLoading = previewLoadingType === spec.type;
            const rowError = docErrors[spec.type] ?? "";
            const uploadBlocked =
              !sessionActive ||
              docConsentActive === false ||
              uploadingDocType !== null ||
              docConsentLoading;

            return (
              <article
                key={spec.type}
                className="dg-stack"
                data-testid={`courier-doc-row-${spec.type}`}
                style={{
                  gap: "10px",
                  padding: "12px",
                  borderRadius: "12px",
                  border: "1px solid var(--dg-border)",
                  background: "var(--dg-surface-muted)",
                }}
              >
                <div
                  style={{
                    display: "flex",
                    justifyContent: "space-between",
                    alignItems: "flex-start",
                    gap: "8px",
                    flexWrap: "wrap",
                  }}
                >
                  <div style={{ minWidth: 0, flex: "1 1 180px" }}>
                    <h3 style={{ margin: 0, fontSize: "1rem", overflowWrap: "anywhere" }}>
                      {spec.label}
                    </h3>
                    <p
                      className="dg-muted"
                      style={{ margin: "4px 0 0", fontSize: "0.875rem", overflowWrap: "anywhere" }}
                    >
                      {spec.helper}
                    </p>
                  </div>
                  <span
                    className="dg-pill"
                    data-testid={`courier-doc-status-${spec.type}`}
                    style={{ flexShrink: 0 }}
                  >
                    {statusText}
                  </span>
                </div>

                {spec.usesDeclaredExpiry ? (
                  <label className="dg-field" htmlFor={`courier-doc-expiry-${spec.type}`}>
                    <span>{spec.expiryLabel ?? "Fecha de vencimiento"}</span>
                    <input
                      id={`courier-doc-expiry-${spec.type}`}
                      data-testid={`courier-doc-expiry-${spec.type}`}
                      className="dg-input"
                      type="date"
                      value={declaredExpiries[spec.type] ?? ""}
                      onChange={(e) => {
                        setDeclaredExpiries((prev) => ({
                          ...prev,
                          [spec.type]: e.target.value,
                        }));
                      }}
                      disabled={uploadBlocked}
                    />
                  </label>
                ) : null}

                {isUploading ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="dg-alert dg-alert--info"
                    data-testid={`courier-doc-progress-${spec.type}`}
                    style={{ margin: 0 }}
                  >
                    Subiendo archivo...
                  </div>
                ) : null}

                {rowError ? (
                  <div
                    role="alert"
                    className="dg-alert dg-alert--error"
                    data-testid={`courier-doc-error-${spec.type}`}
                    style={{ margin: 0, overflowWrap: "anywhere" }}
                  >
                    {rowError}
                  </div>
                ) : null}

                <div className="dg-btn-row">
                  <label
                    className={`dg-btn${uploaded ? " dg-btn--secondary" : ""}`}
                    data-testid={`courier-doc-upload-btn-${spec.type}`}
                    style={{
                      ...TOUCH_BTN_STYLE,
                      cursor: uploadBlocked ? "not-allowed" : "pointer",
                      opacity: uploadBlocked ? 0.6 : 1,
                    }}
                  >
                    <Camera size={18} aria-hidden="true" />
                    <span>
                      {isUploading
                        ? "Subiendo..."
                        : uploaded
                          ? "Reemplazar archivo"
                          : "Tomar foto o elegir archivo"}
                    </span>
                    <input
                      type="file"
                      data-testid={`courier-doc-input-${spec.type}`}
                      accept={DOCUMENT_FILE_ACCEPT}
                      {...(spec.capture ? { capture: spec.capture } : {})}
                      disabled={uploadBlocked}
                      onChange={(e) => {
                        void handleFileChange(spec.type, e);
                      }}
                      style={{
                        position: "absolute",
                        width: "1px",
                        height: "1px",
                        opacity: 0,
                        overflow: "hidden",
                        pointerEvents: "none",
                      }}
                    />
                  </label>

                  {uploaded?.id ? (
                    <button
                      type="button"
                      className="dg-btn dg-btn--secondary"
                      data-testid={`courier-doc-preview-btn-${spec.type}`}
                      style={TOUCH_BTN_STYLE}
                      disabled={isPreviewLoading}
                      onClick={() => {
                        void handlePreviewDocument(uploaded, spec.label);
                      }}
                    >
                      <Eye size={18} aria-hidden="true" />
                      <span>{isPreviewLoading ? "Abriendo..." : "Ver archivo"}</span>
                    </button>
                  ) : null}
                </div>
              </article>
            );
          })}
        </div>

        {/* Vista previa privada mediante blob local (nunca URL pública) */}
        {preview ? (
          <div
            className="dg-card dg-stack"
            data-testid="courier-doc-preview-modal"
            role="region"
            aria-label={`Vista previa de ${preview.label}`}
            style={{
              gap: "10px",
              borderColor: "var(--domigoo-turquoise, #79D5D0)",
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
                gap: "8px",
                flexWrap: "wrap",
              }}
            >
              <strong style={{ overflowWrap: "anywhere" }}>Vista previa: {preview.label}</strong>
              <button
                type="button"
                className="dg-btn dg-btn--secondary"
                data-testid="courier-doc-preview-close"
                style={TOUCH_BTN_STYLE}
                onClick={clearPreview}
              >
                <X size={18} aria-hidden="true" />
                <span>Cerrar vista previa</span>
              </button>
            </div>
            {preview.mimeType.startsWith("image/") ? (
              <img
                src={preview.objectUrl}
                alt={`Vista previa privada de ${preview.label}`}
                data-testid="courier-doc-preview-image"
                style={{
                  maxWidth: "100%",
                  maxHeight: "320px",
                  objectFit: "contain",
                  borderRadius: "8px",
                  border: "1px solid var(--dg-border)",
                }}
              />
            ) : (
              <div className="dg-btn-row">
                <a
                  href={preview.objectUrl}
                  download={`${preview.docType.toLowerCase()}.pdf`}
                  className="dg-btn dg-btn--secondary"
                  data-testid="courier-doc-preview-pdf-link"
                  style={TOUCH_BTN_STYLE}
                >
                  Descargar copia privada (PDF)
                </a>
              </div>
            )}
          </div>
        ) : null}
      </section>

      {/* PASO 3: ENVIAR A VERIFICACIÓN */}
      <section
        className="dg-card dg-stack"
        aria-labelledby="courier-verification-title"
        data-testid="courier-verification-section"
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px", flexWrap: "wrap" }}>
          <CheckCircle2 size={20} aria-hidden="true" />
          <h2 id="courier-verification-title" style={{ margin: 0 }}>
            Paso 3 · Enviar a verificación
          </h2>
        </div>

        <p className="dg-muted" style={{ margin: 0 }}>
          Cuando hayas guardado tu perfil, tu vehículo y los {docProgress.total} documentos
          requeridos, envía tu solicitud para revisión de DOMIGOO.
        </p>

        {!submitReady && docProgress.missing.length > 0 ? (
          <p
            className="dg-muted"
            data-testid="courier-verification-missing-hint"
            style={{ margin: 0 }}
          >
            Pendientes por subir: {docProgress.missing.map((item) => item.label).join(", ")}.
          </p>
        ) : null}

        {verificationError ? (
          <div
            role="alert"
            className="dg-alert dg-alert--error"
            data-testid="courier-verification-error"
            style={{ margin: 0, overflowWrap: "anywhere" }}
          >
            {verificationError}
          </div>
        ) : null}

        {verificationOutcome?.kind === "pending" ? (
          <div
            role="status"
            aria-live="polite"
            className="dg-alert dg-alert--success"
            data-testid="courier-verification-pending"
            style={{ margin: 0, overflowWrap: "anywhere" }}
          >
            {verificationOutcome.message}
          </div>
        ) : null}

        {verificationOutcome?.kind === "needs_changes" ? (
          <div
            role="alert"
            className="dg-alert dg-alert--error dg-stack"
            data-testid="courier-verification-needs-changes"
            style={{ margin: 0, gap: "6px", overflowWrap: "anywhere" }}
          >
            <strong>{verificationOutcome.message}</strong>
            <ul style={{ margin: 0, paddingLeft: "1.2rem" }}>
              {verificationOutcome.observations.map((obs) => (
                <li key={obs}>{obs}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="dg-btn-row">
          <button
            type="button"
            className="dg-btn"
            data-testid="courier-submit-verification-btn"
            style={TOUCH_BTN_STYLE}
            disabled={!submitReady || submittingVerification}
            onClick={() => {
              void handleSubmitVerification();
            }}
          >
            {submittingVerification ? "Enviando solicitud..." : "Enviar a verificación"}
          </button>
        </div>
      </section>
    </div>
  );
}
