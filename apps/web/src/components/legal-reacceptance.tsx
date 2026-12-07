"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { callProxy, ProxyError } from "@/lib/api-client";
import {
  isPublicLegalKind,
  legalReadLink,
  readLegalVersion,
  type LegalVersion,
} from "@/lib/current-legal";
import type { AccountRole } from "@/lib/role-session";

type PendingPurpose =
  "TERMS_ACCEPTANCE" | "ACCOUNT" | "INTERNATIONAL_TRANSMISSION" | "DOCUMENT_STORAGE";
const PURPOSE_LABELS: Readonly<Record<PendingPurpose, string>> = {
  TERMS_ACCEPTANCE: "Acepto los términos aplicables a mi rol",
  ACCOUNT: "Autorizo el tratamiento de mis datos personales",
  INTERNATIONAL_TRANSMISSION:
    "Autorizo por separado la transmisión internacional en los términos informados",
  DOCUMENT_STORAGE: "Autorizo el tratamiento de mis documentos de verificación",
};

type Requirement = { purpose: PendingPurpose; current: LegalVersion | null };

function pendingForRole(input: unknown, role: AccountRole): Requirement[] {
  if (
    typeof input !== "object" ||
    input === null ||
    !("requirements" in input) ||
    !Array.isArray(input.requirements)
  )
    return [];
  return input.requirements.flatMap((raw: unknown): Requirement[] => {
    if (typeof raw !== "object" || raw === null) return [];
    const item = raw as Record<string, unknown>;
    const purpose = item["purpose"];
    const kind = item["kind"];
    if (
      item["role"] !== role ||
      item["accepted"] !== false ||
      typeof purpose !== "string" ||
      !Object.hasOwn(PURPOSE_LABELS, purpose) ||
      typeof kind !== "string" ||
      !isPublicLegalKind(kind)
    )
      return [];
    return [
      { purpose: purpose as PendingPurpose, current: readLegalVersion(item["current"], kind) },
    ];
  });
}

export function LegalReacceptance({ role }: { role: AccountRole }) {
  const [pending, setPending] = useState<Requirement[]>([]);
  const [checked, setChecked] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const load = useCallback(async () => {
    try {
      const response = await callProxy<unknown>("legal-documents/acceptance", "GET");
      setPending(pendingForRole(response, role));
    } catch (err: unknown) {
      // Heredados: no presuponer que existe una aceptación o que la API implementa el contrato.
      if (!(err instanceof ProxyError && [401, 403, 404].includes(err.status))) {
        setMessage("No pudimos consultar la actualización de documentos. Intenta de nuevo.");
      }
    }
  }, [role]);

  useEffect(() => {
    void load();
  }, [load]);

  async function accept(item: Requirement) {
    if (!item.current || checked !== item.purpose || busy) return;
    setBusy(true);
    setMessage("");
    try {
      await callProxy<unknown>("legal-documents/acceptance", "POST", {
        role,
        purpose: item.purpose,
        legalDocumentId: item.current.id,
        accepted: true,
        channel: "WEB",
      });
      setChecked("");
      await load();
    } catch (err: unknown) {
      setChecked("");
      if (err instanceof ProxyError && err.status === 422) {
        setMessage("El documento cambió. Revisa la nueva versión y vuelve a confirmar.");
        await load();
      } else {
        setMessage("No se pudo guardar tu decisión. Intenta de nuevo.");
      }
    } finally {
      setBusy(false);
    }
  }

  if (pending.length === 0 && !message) return null;
  return (
    <section
      className="dg-stack"
      aria-label="Actualización de documentos legales"
      data-testid="legal-reacceptance"
    >
      <h3>Actualización de documentos legales</h3>
      {message ? <p role="status">{message}</p> : null}
      {message && pending.length === 0 ? (
        <button type="button" className="dg-btn dg-btn--secondary" onClick={() => void load()}>
          Volver a consultar
        </button>
      ) : null}
      {pending.map((item) => (
        <div key={item.purpose}>
          {item.current ? (
            <>
              <Link className="dg-inline-link" href={legalReadLink(item.current)}>
                Leer versión {item.current.version}
              </Link>
              <label className="dg-check-row">
                <input
                  type="checkbox"
                  checked={checked === item.purpose}
                  disabled={busy}
                  onChange={(event) => {
                    setChecked(event.target.checked ? item.purpose : "");
                  }}
                />
                {PURPOSE_LABELS[item.purpose]}
              </label>
              <button
                type="button"
                className="dg-btn"
                disabled={busy || checked !== item.purpose}
                onClick={() => void accept(item)}
              >
                Confirmar esta decisión
              </button>
            </>
          ) : (
            <p>Este documento aún no está disponible para aceptar.</p>
          )}
        </div>
      ))}
    </section>
  );
}
