export const ADMIN_ROLES = ["SUPERADMIN", "OPERATIONS", "SECURITY", "REVIEWER"] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];

export type AdminSectionId =
  | "stats"
  | "restaurants"
  | "verification"
  | "subscriptions"
  | "privacy"
  | "accounts"
  | "legal"
  | "system";

export type AdminSectionMeta = {
  id: AdminSectionId;
  anchor: string;
  navLabel: string;
  title: string;
};

export const ADMIN_SECTION_META: Record<AdminSectionId, AdminSectionMeta> = {
  stats: {
    id: "stats",
    anchor: "admin-estadisticas",
    navLabel: "Estadísticas",
    title: "Estadísticas operativas",
  },
  restaurants: {
    id: "restaurants",
    anchor: "admin-restaurantes",
    navLabel: "Restaurantes",
    title: "Restaurantes en revisión",
  },
  verification: {
    id: "verification",
    anchor: "admin-verificacion",
    navLabel: "Verificación",
    title: "Bandeja de verificación de domiciliarios",
  },
  subscriptions: {
    id: "subscriptions",
    anchor: "admin-suscripciones",
    navLabel: "Suscripciones",
    title: "Reconocimiento de declaración de suscripción",
  },
  privacy: {
    id: "privacy",
    anchor: "admin-privacidad",
    navLabel: "Privacidad",
    title: "Privacidad y solicitudes de habeas data",
  },
  system: {
    id: "system",
    anchor: "admin-sistema",
    navLabel: "Estado del sistema",
    title: "Estado del sistema",
  },
  legal: {
    id: "legal",
    anchor: "admin-legal",
    navLabel: "Documentos legales",
    title: "Documentos legales",
  },
  accounts: {
    id: "accounts",
    anchor: "admin-cuentas",
    navLabel: "Cuentas",
    title: "Cuentas y restablecimiento de contraseña",
  },
};

const ROLE_SECTIONS: Record<AdminRole, readonly AdminSectionId[]> = {
  SUPERADMIN: [
    "stats",
    "restaurants",
    "verification",
    "subscriptions",
    "privacy",
    "accounts",
    "legal",
    "system",
  ],
  OPERATIONS: ["stats", "restaurants", "subscriptions", "system"],
  SECURITY: ["privacy"],
  REVIEWER: ["verification", "subscriptions"],
};

const ROLE_LABELS: Record<AdminRole, string> = {
  SUPERADMIN: "Superadministración",
  OPERATIONS: "Operaciones",
  SECURITY: "Seguridad y privacidad",
  REVIEWER: "Revisión documental",
};

export function parseAdminRole(value: unknown): AdminRole | null {
  if (typeof value !== "string") {
    return null;
  }
  return ADMIN_ROLES.find((role) => role === value) ?? null;
}

export function getAdminSectionsForRole(
  role: AdminRole | null | undefined,
): readonly AdminSectionId[] {
  if (!role) {
    return [];
  }
  return ROLE_SECTIONS[role];
}

export function getInitialSectionForRole(
  role: AdminRole | null | undefined,
): AdminSectionId | null {
  return getAdminSectionsForRole(role)[0] ?? null;
}

export function canAccessSection(
  role: AdminRole | null | undefined,
  section: AdminSectionId,
): boolean {
  return getAdminSectionsForRole(role).includes(section);
}

export function canLoadAdminStats(role: AdminRole | null | undefined): boolean {
  return role === "SUPERADMIN" || role === "OPERATIONS";
}

/** Solo SUPERADMIN y OPERATIONS pueden listar, activar o devolver restaurantes (ORDEN 054). */
export function canManageAdminRestaurants(role: AdminRole | null | undefined): boolean {
  return role === "SUPERADMIN" || role === "OPERATIONS";
}

/** Solo SUPERADMIN puede restablecer contraseñas desde la sección Cuentas (ORDEN 055). */
export function canManageAdminAccounts(role: AdminRole | null | undefined): boolean {
  return role === "SUPERADMIN";
}

/** Solo SUPERADMIN y OPERATIONS pueden cancelar pedidos (POST /v1/admin/orders/:id/cancel). */
export function canCancelAdminOrders(role: AdminRole | null | undefined): boolean {
  return role === "SUPERADMIN" || role === "OPERATIONS";
}

export function adminRoleLabel(role: AdminRole): string {
  return ROLE_LABELS[role];
}

export const ADMIN_ROLE_FORBIDDEN_FALLBACK =
  "No tienes permisos con tu rol administrativo para realizar esta acción.";

export function formatAdminApiError(status: number, parsed: unknown): string {
  const rec =
    typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : null;
  const code = typeof rec?.["code"] === "string" ? rec["code"] : undefined;
  const rawMessage = typeof rec?.["message"] === "string" ? rec["message"].trim() : "";

  if (status === 403) {
    if (code === "ADMIN_ROLE_FORBIDDEN") {
      return rawMessage || ADMIN_ROLE_FORBIDDEN_FALLBACK;
    }
    return rawMessage || ADMIN_ROLE_FORBIDDEN_FALLBACK;
  }
  if (status === 401) {
    return rawMessage || "Tu sesión administrativa expiró. Inicia sesión de nuevo.";
  }
  if (rawMessage) {
    return rawMessage;
  }
  return `Error ${String(status)}`;
}

export type DataSubjectRequestAction = "COMPLETE" | "DENY";

const DSR_TYPE_LABELS: Record<string, string> = {
  ACCESS: "Acceso a datos",
  CORRECTION: "Corrección de datos",
  DELETION: "Supresión de datos",
  REVOCATION: "Revocatoria de consentimiento",
  COMPLAINT: "Reclamo de privacidad",
};

const DSR_STATUS_LABELS: Record<string, string> = {
  OPEN: "Abierta",
  COMPLETED: "Completada",
  DENIED: "Rechazada",
};

const DSR_ACTION_LABELS: Record<DataSubjectRequestAction, string> = {
  COMPLETE: "Completar solicitud",
  DENY: "Rechazar solicitud",
};

export function dsrTypeLabel(type: string): string {
  return DSR_TYPE_LABELS[type] ?? type;
}

export function dsrStatusLabel(status: string): string {
  return DSR_STATUS_LABELS[status] ?? status;
}

export function dsrActionLabel(action: DataSubjectRequestAction): string {
  return DSR_ACTION_LABELS[action];
}
