"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { parseSystemStatus, type SystemStatus } from "@/lib/admin-system-status";

export function AdminSystemStatus() {
  const [value, setValue] = useState<SystemStatus | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const pending = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    pending.current?.abort();
    const request = new AbortController();
    pending.current = request;
    setLoading(true);
    setValue(null);
    setError("");
    const timeout = setTimeout(() => {
      request.abort("timeout");
    }, 8000);
    try {
      const response = await fetch("/api/proxy/admin/system-status", {
        cache: "no-store",
        signal: request.signal,
      });
      if (pending.current !== request) return;
      if (response.status === 401 || response.status === 403) {
        setError("No se pudo autorizar la consulta. Revisa tu sesión y permisos.");
        return;
      }
      const result = response.ok ? parseSystemStatus(await response.json()) : null;
      if (pending.current !== request) return;
      if (!result) {
        setError("No se pudo confirmar el estado de la API.");
        return;
      }
      setValue(result);
    } catch {
      if (pending.current === request) setError("No se pudo confirmar el estado de la API.");
    } finally {
      clearTimeout(timeout);
      if (pending.current === request) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      pending.current?.abort();
      pending.current = null;
    };
  }, [refresh]);

  const counts = value?.legalStore.counts;
  return (
    <section id="admin-sistema" className="adm-card" data-testid="section-system">
      <h2 className="adm-card-title">Estado del sistema</h2>
      <p>Consulta de solo lectura. No inspecciona contenedores ni activa documentos.</p>
      <button className="adm-btn" type="button" onClick={() => void refresh()} disabled={loading}>
        {loading ? "Consultando..." : "Actualizar estado"}
      </button>
      {error ? <p role="alert">{error}</p> : null}
      {value ? (
        <div role="status" data-testid="admin-system-status">
          <p>
            <strong>API:</strong> disponible. <strong>Consulta de versiones:</strong>{" "}
            {value.legalStore.status === "reachable" ? "disponible" : "no disponible"}.
          </p>
          <p>
            Verificado:{" "}
            <time dateTime={value.checkedAt}>
              {new Date(value.checkedAt).toLocaleString("es-CO")}
            </time>
          </p>
          {counts ? (
            <>
              <dl className="adm-stats-grid">
                <div className="adm-stat-box">
                  <dt>Borradores</dt>
                  <dd>{counts.draft}</dd>
                </div>
                <div className="adm-stat-box">
                  <dt>Publicadas</dt>
                  <dd>{counts.published}</dd>
                </div>
                <div className="adm-stat-box">
                  <dt>Publicadas con fecha alcanzada</dt>
                  <dd>{counts.effective}</dd>
                </div>
                <div className="adm-stat-box">
                  <dt>Programadas</dt>
                  <dd>{counts.scheduled}</dd>
                </div>
                <div className="adm-stat-box">
                  <dt>Retiradas</dt>
                  <dd>{counts.retired}</dd>
                </div>
              </dl>
              <p>
                Estos conteos incluyen historial. No certifican que una versión sea la vigente para
                un trámite.
              </p>
            </>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
