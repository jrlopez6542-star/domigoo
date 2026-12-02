// ORDEN 046 (L4-C) y ORDEN 052 (decisiones del propietario t289, 2026-12-02):
// matriz de retención por categoría de datos (criterio P4).
//
// Los plazos objetivo provienen de los textos legales finales fijados por el responsable
// (política de tratamiento de datos, sección 10; no son plazos legales ni certifican
// cumplimiento normativo). La purga (`retention-purge.ts`) sigue en simulación (`dry-run`)
// por defecto, con guardia explícita (`allowDestructive` y base local en CLI) y sin ningún
// cron, ruta HTTP ni tarea de Vercel que la invoque.
//
// `currentEnforcedDays` describe lo que el cron de mantenimiento (`maintenance.service.ts`)
// aplica hoy: `location_pings` pasa a 30 días (alineado con la política §10 por decisión t289)
// y `tracking_accesses` se mantiene en 90 días.
//
// Seguimientos pendientes (NO implementados en esta orden por seguridad/alcance):
// - Auditoría (`audit_logs`): 3 años y eliminación/truncado de IP a 90 días (tabla append-only
//   por trigger; ARC-001 prohíbe borrar auditoría sin autorización expresa).
// - Imágenes de documentos de domiciliarios: cuenta activa + 1 año y resultado 3 años
//   (pendiente inventario y borrado de objetos; no se borran archivos).
// - Datos de cuenta: 30 días tras baja, salvo evidencias (no existe estado de baja automatizado).
// - Copias de respaldo: plazo más largo de los datos contenidos con rotación documentada
//   (borrado manual con autorización, fuera de esta orden).

export type RetentionCategoryKey =
  | "location_pings"
  | "tracking_accesses"
  | "audit_logs"
  | "order_customer_data"
  | "courier_documents"
  | "consent_evidence"
  | "data_subject_requests"
  | "user_accounts"
  | "technical_sessions"
  | "backups";

/** Categorías mínimas exigidas por el criterio P4. */
export type P4Category =
  | "evidencias_de_consentimiento"
  | "datos_de_pedidos"
  | "geolocalizacion"
  | "registros_tecnicos_y_mantenimiento"
  | "incidentes_y_reclamaciones"
  | "respaldos_y_copias"
  // Categorías adicionales a las seis mínimas de P4:
  | "documentos_de_verificacion"
  | "cuentas_de_usuario";

export type RetentionMechanism = "DELETE" | "ANONYMIZE" | "RETAIN" | "MANUAL";

export type RetentionCategory = {
  readonly key: RetentionCategoryKey;
  readonly p4Category: P4Category;
  readonly dataDescription: string;
  readonly purpose: string;
  /** Rol, nunca el nombre de una persona: el nombre del responsable vive en la configuración publicada. */
  readonly responsible: "RESPONSABLE_DEL_TRATAMIENTO";
  readonly startEvent: string;
  /** Plazo objetivo en días fijado por el responsable (política §10); null si no aplica cifra fija. */
  readonly proposedPeriodDays: number | null;
  /** Siempre "PROPUESTA": plazos internos fijados por el responsable, sin certificar cumplimiento legal. */
  readonly periodStatus: "PROPUESTA";
  readonly mechanism: RetentionMechanism;
  readonly exceptions: string;
  /** Lo que aplica hoy el cron de mantenimiento; null si hoy no hay purga automática. */
  readonly currentEnforcedDays: number | null;
  readonly currentCodeBehaviour: string;
  /**
   * true solo si el comando de purga sabe ejecutar esta categoría en modo destructivo
   * (y aun así únicamente con bandera explícita y contra una base local de pruebas).
   */
  readonly purgeImplemented: boolean;
  readonly source: string;
};

export const RETENTION_MATRIX_VERSION = "l4c-046-propuesta-1";

export const RETENTION_MATRIX: readonly RetentionCategory[] = [
  {
    key: "location_pings",
    p4Category: "geolocalizacion",
    dataDescription: "Pings GPS del domiciliario (location_pings)",
    purpose: "Coordinación de la entrega, seguridad e incidentes",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "recordedAt",
    proposedPeriodDays: 30,
    periodStatus: "PROPUESTA",
    mechanism: "DELETE",
    exceptions: "Se conservan los pings de pedidos con incidente o reclamo abierto hasta su cierre",
    currentEnforcedDays: 30,
    currentCodeBehaviour: "El cron de mantenimiento borra a los 30 días (salvo incidente abierto)",
    purgeImplemented: true,
    source: "política §10 (t289); PC-09; ORDEN-046; ORDEN-052",
  },
  {
    key: "tracking_accesses",
    p4Category: "registros_tecnicos_y_mantenimiento",
    dataDescription: "Accesos al enlace de seguimiento (IP y user-agent)",
    purpose: "Seguridad y antiabuso del enlace público",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "accessedAt",
    proposedPeriodDays: 90,
    periodStatus: "PROPUESTA",
    mechanism: "DELETE",
    exceptions: "Ninguna",
    currentEnforcedDays: 90,
    currentCodeBehaviour: "El cron de mantenimiento borra a los 90 días",
    purgeImplemented: true,
    source: "política §10 (t289); PC-09; §22",
  },
  {
    key: "audit_logs",
    p4Category: "registros_tecnicos_y_mantenimiento",
    dataDescription: "Auditoría (audit_logs), incluida la IP",
    purpose: "Trazabilidad y defensa",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "createdAt",
    proposedPeriodDays: 1095,
    periodStatus: "PROPUESTA",
    mechanism: "RETAIN",
    exceptions:
      "Seguimiento pendiente: ARC-001 prohíbe borrar auditoría sin autorización expresa y audit_logs es de solo inserción por trigger; eliminar o truncar la IP a los 90 días tampoco se implementa aquí",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga ni truncado de IP; la tabla rechaza UPDATE por trigger",
    purgeImplemented: false,
    source: "política §10 (t289: 3 años; IP a 90 días — seguimiento); ARC-001",
  },
  {
    key: "order_customer_data",
    p4Category: "datos_de_pedidos",
    dataDescription:
      "Datos del cliente en el pedido: nombre, teléfono, dirección, referencia y coordenadas de entrega",
    purpose: "Soporte, reclamos de consumo (art. 53 Ley 1480)",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Cierre del pedido (entregado, vencido, cancelado o fallido)",
    proposedPeriodDays: 180,
    periodStatus: "PROPUESTA",
    mechanism: "ANONYMIZE",
    exceptions:
      "Pedidos con incidente o reclamo abierto; se conservan la identidad del restaurante y los datos no personales del pedido",
    currentEnforcedDays: null,
    currentCodeBehaviour:
      "Simulación en retention-purge.ts (sin ejecución automática; anonimización directa solo por DSR)",
    purgeImplemented: true,
    source: "política §10 (t289); ORDEN-046; ORDEN-052",
  },
  {
    key: "courier_documents",
    p4Category: "documentos_de_verificacion",
    dataDescription: "Imágenes de documentos de verificación de domiciliarios",
    purpose: "Verificación y seguridad (Ley 2466 art. 26)",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Desactivación o rechazo de la cuenta (cuenta activa + 1 año)",
    proposedPeriodDays: 365,
    periodStatus: "PROPUESTA",
    mechanism: "MANUAL",
    exceptions:
      "Seguimiento pendiente: imágenes cuenta activa + 1 año y resultado de verificación 3 años; no se borran archivos y quedan pendientes el inventario y borrado de objetos",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga (no se borran archivos)",
    purgeImplemented: false,
    source: "política §10 (t289); PC-09 (seguimiento de inventario y borrado)",
  },
  {
    key: "consent_evidence",
    p4Category: "evidencias_de_consentimiento",
    dataDescription: "Evidencia de autorizaciones y aceptaciones (consent_records)",
    purpose: "Prueba de la autorización (Decreto 1377 art. 8)",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Revocación o fin del tratamiento",
    proposedPeriodDays: 1095,
    periodStatus: "PROPUESTA",
    mechanism: "RETAIN",
    exceptions:
      "Evidencia de autorizaciones: mientras dure el tratamiento y 3 años más (1095 días); aceptación de condiciones (datos mínimos): 10 años (3650 días) desde la terminación. Tabla inmutable por trigger, solo documentado y sin purga",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Inmutable, sin purga",
    purgeImplemented: false,
    source: "política §10 (t289); criterio P4; ORDEN-052",
  },
  {
    key: "data_subject_requests",
    p4Category: "incidentes_y_reclamaciones",
    dataDescription: "Solicitudes de titulares (DSR) e incidentes",
    purpose: "Prueba de atención de derechos y reclamos",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "closedAt",
    proposedPeriodDays: 1095,
    periodStatus: "PROPUESTA",
    mechanism: "MANUAL",
    exceptions:
      "Reclamos o actuaciones abiertas; solo documentado (3 años desde el cierre), sin purga automática",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga automática",
    purgeImplemented: false,
    source: "política §10 (t289); §22",
  },
  {
    key: "user_accounts",
    p4Category: "cuentas_de_usuario",
    dataDescription: "Perfil de cuenta (usuarios dados de baja)",
    purpose: "Prestación del servicio",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Baja de la cuenta",
    proposedPeriodDays: 30,
    periodStatus: "PROPUESTA",
    mechanism: "MANUAL",
    exceptions:
      "Seguimiento pendiente: 30 días tras la baja salvo evidencias de autorizaciones (3 años) y aceptación de condiciones (10 años); hoy no existe estado de baja automatizado",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga (no hay estado de baja automatizado; seguimiento)",
    purgeImplemented: false,
    source: "política §10 (t289); §22",
  },
  {
    key: "technical_sessions",
    p4Category: "registros_tecnicos_y_mantenimiento",
    dataDescription: "Sesiones, claves de idempotencia, límites de tasa e invitaciones vencidas",
    purpose: "Seguridad",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Expiración",
    proposedPeriodDays: 0,
    periodStatus: "PROPUESTA",
    mechanism: "DELETE",
    exceptions: "Ninguna",
    currentEnforcedDays: 0,
    currentCodeBehaviour: "El cron de mantenimiento borra al expirar (ya implementado)",
    purgeImplemented: false,
    source: "PC-09 (implementado)",
  },
  {
    key: "backups",
    p4Category: "respaldos_y_copias",
    dataDescription: "Respaldos (rama Neon, volcados locales)",
    purpose: "Recuperación ante fallos",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Creación del respaldo",
    proposedPeriodDays: null,
    periodStatus: "PROPUESTA",
    mechanism: "MANUAL",
    exceptions:
      "Seguimiento fuera de esta orden: conservar por el plazo más largo de los datos que contengan con rotación documentada; borrado manual con autorización",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin vencimiento automático (rotación/borrado manual con autorización)",
    purgeImplemented: false,
    source: "política §10 (t289); PC-09; respuesta 23",
  },
];

export function retentionCategory(key: RetentionCategoryKey): RetentionCategory {
  const found = RETENTION_MATRIX.find((c) => c.key === key);
  if (found === undefined) {
    throw new Error(`Categoría de retención desconocida: ${key}`);
  }
  return found;
}

/** Días que aplica HOY el cron de mantenimiento (comportamiento vigente, no la propuesta). */
export function currentEnforcedDays(key: "location_pings" | "tracking_accesses"): number {
  const days = retentionCategory(key).currentEnforcedDays;
  if (days === null || !Number.isInteger(days) || days < 1) {
    throw new Error(`La categoría ${key} no tiene un plazo vigente válido`);
  }
  return days;
}
