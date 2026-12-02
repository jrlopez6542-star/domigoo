// ORDEN 046 (L4-C): matriz de retención por categoría de datos (criterio P4).
//
// Esto es DATO/CONFIGURACIÓN, no una política aprobada. Todos los plazos son PROPUESTAS
// (decisión L3a: se someten a revisión jurídica; 30 días de GPS y 90 días de registros
// técnicos NO están aprobados como plazos legales). Ningún plazo de esta tabla se aplica
// automáticamente: el comando de purga (`retention-purge.ts`) corre en simulación por
// defecto y no hay ningún cron ni tarea en Vercel que lo invoque.
//
// `currentEnforcedDays` describe lo que el código YA hace hoy en el cron de mantenimiento
// existente (`maintenance.service.ts`), para que el texto publicado pueda coincidir con el
// código. Cambiar ese comportamiento exige autorización expresa del propietario.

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
  /** Plazo propuesto en días; null cuando la revisión jurídica aún no propone cifra. */
  readonly proposedPeriodDays: number | null;
  /** Siempre "PROPUESTA": ningún plazo de esta tabla está aprobado. */
  readonly periodStatus: "PROPUESTA";
  readonly mechanism: RetentionMechanism;
  readonly exceptions: string;
  /** Lo que hace hoy el cron existente; null si hoy no hay purga automática. */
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
    exceptions: "Se conservan los pings de pedidos con incidente abierto hasta su cierre",
    currentEnforcedDays: 90,
    currentCodeBehaviour: "El cron de mantenimiento borra a los 90 días (salvo incidente abierto)",
    purgeImplemented: true,
    source: "propuestas-correccion PC-09; respuestas-analisis-juridico §22; ORDEN-046",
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
    source: "PC-09; §22",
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
      "ARC-001 prohíbe borrar información de auditoría sin autorización expresa: el comando solo cuenta filas; truncar la IP a 90 días también queda como propuesta",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga; la tabla rechaza UPDATE por trigger",
    purgeImplemented: false,
    source: "§22 (3 años; IP a 90 días); ARC-001",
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
      "Pedidos con incidente abierto; se conservan la identidad del restaurante y los datos no personales del pedido",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin anonimización automática (solo por solicitud de supresión DSR)",
    purgeImplemented: true,
    source: "§22; ORDEN-046",
  },
  {
    key: "courier_documents",
    p4Category: "documentos_de_verificacion",
    dataDescription: "Imágenes de documentos de verificación de domiciliarios",
    purpose: "Verificación y seguridad (Ley 2466 art. 26)",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Desactivación o rechazo de la cuenta",
    proposedPeriodDays: 365,
    periodStatus: "PROPUESTA",
    mechanism: "MANUAL",
    exceptions:
      "El resultado de la verificación (fecha, revisor, vigencias) se conservaría 3 años; borrar archivos exige inventario del almacenamiento",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga",
    purgeImplemented: false,
    source: "§22; PC-09 (pendiente de inventario)",
  },
  {
    key: "consent_evidence",
    p4Category: "evidencias_de_consentimiento",
    dataDescription: "Evidencia de autorizaciones y aceptaciones (consent_records)",
    purpose: "Prueba de la autorización (Decreto 1377 art. 8)",
    responsible: "RESPONSABLE_DEL_TRATAMIENTO",
    startEvent: "Revocación o fin de la relación",
    proposedPeriodDays: null,
    periodStatus: "PROPUESTA",
    mechanism: "RETAIN",
    exceptions:
      "Mientras dure el tratamiento + 3 años (propuesta); la tabla es inmutable por trigger. Conservar la evidencia no justifica conservar los demás datos",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Inmutable, sin purga",
    purgeImplemented: false,
    source: "§22; criterio P4",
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
    exceptions: "Reclamos o actuaciones abiertas",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga",
    purgeImplemented: false,
    source: "§22",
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
    exceptions: "Evidencias de consentimiento y aceptaciones contractuales (10 años propuesto)",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin purga (no hay estado de baja automatizado)",
    purgeImplemented: false,
    source: "§22",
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
    exceptions: "Fuera de la base de datos: borrado verificado y manual, con autorización",
    currentEnforcedDays: null,
    currentCodeBehaviour: "Sin vencimiento",
    purgeImplemented: false,
    source: "PC-09; respuesta 23",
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
