"use client";

import { Scale } from "lucide-react";
import { useState } from "react";
import {
  LEGAL_ACCESS_LABEL,
  LEGAL_KIND_LABEL,
  type HistoryLegalVersion,
  type LegalCatalog,
} from "@/lib/legal-catalog";

function historyStatus(doc: HistoryLegalVersion): string {
  if (doc.status === "DRAFT") return "Borrador registrado · No vigente";
  if (doc.status === "RETIRED") return "Retirado";
  if (doc.current) return "Publicado · Vigente";
  if (doc.effectiveFrom && Date.parse(doc.effectiveFrom) > Date.now()) {
    return "Publicado · Vigencia futura";
  }
  return "Publicado · No vigente";
}

type Result =
  | { state: "INITIAL" }
  | { state: "LOADING" }
  | { state: "ERROR"; message: string }
  | { state: "LOADED"; catalog: LegalCatalog };

export function AdminLegalCatalog() {
  const [result, setResult] = useState<Result>({ state: "INITIAL" });

  async function loadCatalog() {
    setResult({ state: "LOADING" });
    try {
      const response = await fetch("/api/legal/catalog", { cache: "no-store" });
      if (response.status === 401 || response.status === 403) {
        setResult({ state: "ERROR", message: "Revisa tu sesión de superadministración." });
        return;
      }
      if (!response.ok) throw new Error("CATALOG_UNAVAILABLE");
      setResult({ state: "LOADED", catalog: (await response.json()) as LegalCatalog });
    } catch {
      setResult({
        state: "ERROR",
        message: "No se pudo consultar el catálogo legal. Intenta de nuevo.",
      });
    }
  }

  return (
    <section id="admin-legal" data-testid="section-legal" className="adm-card">
      <h2 className="adm-card-title">
        <Scale size={20} aria-hidden="true" />
        Documentos legales
      </h2>
      <p>Consulta el paquete preparado para aprobación y las versiones vigentes en este entorno.</p>
      <button
        type="button"
        className="adm-btn"
        disabled={result.state === "LOADING"}
        onClick={() => void loadCatalog()}
      >
        {result.state === "LOADING" ? "Consultando..." : "Consultar catálogo legal"}
      </button>
      {result.state === "LOADING" ? <p role="status">Consultando catálogo legal…</p> : null}
      {result.state === "ERROR" ? (
        <p role="alert" className="adm-alert adm-alert--error">
          {result.message}
        </p>
      ) : null}
      {result.state === "LOADED" ? (
        <div aria-live="polite">
          <h3>Paquete {result.catalog.package.version} · No vigente</h3>
          <p>
            Preparado para revisión. Este catálogo no crea ni publica borradores en la base de
            datos, no activa textos ni modifica las aceptaciones registradas.
          </p>
          <ul className="adm-case-list" aria-label="Documentos del paquete">
            {result.catalog.package.documents.map((doc) => (
              <li key={doc.code} className="adm-case-item">
                <strong>
                  {doc.code} · {doc.title}
                </strong>
                <br />
                {LEGAL_ACCESS_LABEL[doc.access]}
              </li>
            ))}
          </ul>
          <h3>Versiones vigentes en este entorno</h3>
          {result.catalog.current.state === "UNAVAILABLE" ? (
            <p role="status">No se pudo verificar la vigencia de los documentos en este entorno.</p>
          ) : result.catalog.current.documents.length === 0 ? (
            <p>No hay versiones vigentes informadas por la API en este entorno.</p>
          ) : (
            <ul className="adm-case-list" aria-label="Versiones vigentes">
              {result.catalog.current.documents.map((doc) => (
                <li key={doc.kind} className="adm-case-item">
                  <strong>{LEGAL_KIND_LABEL[doc.kind]}</strong> · {doc.version}
                </li>
              ))}
            </ul>
          )}
          <h3>Historial en este entorno</h3>
          {result.catalog.history.state === "UNAVAILABLE" ? (
            <p>
              No se pudo verificar el historial de borradores, versiones anteriores o retiradas.
            </p>
          ) : result.catalog.history.documents.length === 0 ? (
            <p>No hay documentos registrados en el historial de este entorno.</p>
          ) : (
            <>
              {result.catalog.history.truncated ? (
                <p>Se muestran hasta las 100 versiones más recientes.</p>
              ) : null}
              <ul className="adm-case-list" aria-label="Historial de versiones">
                {result.catalog.history.documents.map((doc) => (
                  <li key={`${doc.kind}-${doc.version}`} className="adm-case-item">
                    <strong>{LEGAL_KIND_LABEL[doc.kind]}</strong> · {doc.version}
                    <br />
                    {historyStatus(doc)}
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      ) : null}
    </section>
  );
}
