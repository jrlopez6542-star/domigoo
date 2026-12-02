import { callProxy, ProxyError } from "./api-client";

export type PublicRestaurantItem = {
  tradeName: string;
  branchName: string;
  neighborhood: string | null;
  whatsapp: string;
};

export type PublicRestaurantDirectoryPage = {
  items: PublicRestaurantItem[];
  total: number;
  limit: number;
  offset: number;
};

export const PUBLIC_DIRECTORY_PAGE_SIZE = 20;
export const PUBLIC_DIRECTORY_MAX_LIMIT = 50;
export const COLOMBIA_WHATSAPP_PATTERN = /^\+57\d{10}$/;
export const WHATSAPP_INITIAL_TEXT = "Hola, te escribo desde DOMIGOO para pedir comida.";

export const PUBLIC_DIRECTORY_EMPTY_MESSAGE = "Aún no hay restaurantes con WhatsApp público";
export const PUBLIC_DIRECTORY_ERROR_MESSAGE =
  "No pudimos cargar los restaurantes disponibles. Intenta de nuevo.";
export const PUBLIC_DIRECTORY_RATE_LIMIT_MESSAGE = "Demasiadas consultas, intenta en un minuto";

export const PUBLIC_PHONE_HELPER_TEXT = "+57 seguido de 10 dígitos";
export const PUBLIC_PHONE_INVALID_MESSAGE =
  "El teléfono público de WhatsApp debe tener formato +57 seguido de 10 dígitos";
export const PUBLIC_PHONE_FORBIDDEN_MESSAGE =
  "Solo el dueño del restaurante puede cambiar el WhatsApp público de la sucursal.";
export const PUBLIC_PHONE_SAVED_MESSAGE = "WhatsApp público guardado correctamente.";
export const PUBLIC_PHONE_CLEARED_MESSAGE =
  "WhatsApp público quitado. Esta sucursal ya no aparece en el directorio.";

/**
 * ORDEN 042 (L4-B): publicar el WhatsApp de la sucursal en el directorio exige una autorización
 * expresa, separada y registrada (quién, cuándo, número, versión del texto). La casilla nunca viene
 * marcada para un número sin autorización; desmarcarla y guardar, o quitar el número, deja de
 * publicarlo. La API responde 422 `PUBLIC_PHONE_CONSENT_REQUIRED` si se envía un número sin
 * `publicationConsent: true`.
 */
export const PUBLIC_PHONE_CONSENT_FIELD = "publicationConsent";
export const PUBLIC_PHONE_CONSENT_REQUIRED_CODE = "PUBLIC_PHONE_CONSENT_REQUIRED";
export const PUBLIC_PHONE_CONSENT_LABEL =
  "Autorizo a DOMIGOO a publicar este número de WhatsApp en el directorio público para que los clientes contacten a la sucursal. Puedo retirar esta autorización desmarcando la casilla o quitando el número.";
export const PUBLIC_PHONE_CONSENT_REQUIRED_MESSAGE =
  "Para publicar el WhatsApp en el directorio marca la autorización de publicación.";
export const PUBLIC_PHONE_UNAUTHORIZED_NOTICE =
  "Este número está guardado pero NO se muestra en el directorio: falta la autorización expresa de publicación.";
export const PUBLIC_PHONE_PUBLICATION_STOPPED_MESSAGE =
  "Retiraste la autorización: quitamos el WhatsApp público y esta sucursal ya no aparece en el directorio.";

export type PublicPhoneEditorState = {
  branchId: string | undefined;
  /** Casilla de autorización expresa de publicación (ORDEN 042). */
  publicationConsent: boolean;
  inputValue: string;
  saving: boolean;
  clearing: boolean;
  errorMessage: string;
  successMessage: string;
};

export type PublicPhoneEditorAction =
  | {
      type: "sync_branch";
      branchId: string | undefined;
      publicPhone: string;
      publicationAuthorized?: boolean;
    }
  | { type: "input_change"; value: string }
  | { type: "consent_change"; checked: boolean }
  | { type: "save_start" }
  | { type: "save_error"; message: string }
  | { type: "save_success"; publicPhone: string }
  | { type: "clear_start" }
  | { type: "clear_error"; message: string }
  | { type: "clear_success"; message?: string };

export function createPublicPhoneEditorState(
  branchId: string | undefined,
  publicPhone: string,
  publicationAuthorized = false,
): PublicPhoneEditorState {
  return {
    branchId,
    publicationConsent: publicPhone !== "" && publicationAuthorized,
    inputValue: publicPhone,
    saving: false,
    clearing: false,
    errorMessage: "",
    successMessage: "",
  };
}

export function publicPhoneEditorReducer(
  state: PublicPhoneEditorState,
  action: PublicPhoneEditorAction,
): PublicPhoneEditorState {
  switch (action.type) {
    case "sync_branch":
      if (action.branchId !== state.branchId) {
        return {
          branchId: action.branchId,
          publicationConsent: action.publicPhone !== "" && action.publicationAuthorized === true,
          inputValue: action.publicPhone,
          saving: false,
          clearing: false,
          errorMessage: "",
          successMessage: "",
        };
      }
      return {
        ...state,
        publicationConsent: action.publicPhone !== "" && action.publicationAuthorized === true,
        inputValue: action.publicPhone,
      };
    case "input_change":
      // Cambiar el número exige volver a autorizar su publicación de forma expresa.
      return {
        ...state,
        inputValue: action.value,
        publicationConsent: action.value === state.inputValue ? state.publicationConsent : false,
        errorMessage: "",
        successMessage: "",
      };
    case "consent_change":
      return {
        ...state,
        publicationConsent: action.checked,
        errorMessage: "",
        successMessage: "",
      };
    case "save_start":
      return {
        ...state,
        saving: true,
        errorMessage: "",
        successMessage: "",
      };
    case "save_error":
      return {
        ...state,
        saving: false,
        errorMessage: action.message,
        successMessage: "",
      };
    case "save_success":
      return {
        ...state,
        saving: false,
        inputValue: action.publicPhone,
        publicationConsent: action.publicPhone !== "",
        errorMessage: "",
        successMessage: PUBLIC_PHONE_SAVED_MESSAGE,
      };
    case "clear_start":
      return {
        ...state,
        clearing: true,
        errorMessage: "",
        successMessage: "",
      };
    case "clear_error":
      return {
        ...state,
        clearing: false,
        errorMessage: action.message,
        successMessage: "",
      };
    case "clear_success":
      return {
        ...state,
        clearing: false,
        inputValue: "",
        publicationConsent: false,
        errorMessage: "",
        successMessage: action.message ?? PUBLIC_PHONE_CLEARED_MESSAGE,
      };
  }
}

export function buildPublicDirectoryPath(options: {
  q?: string;
  limit?: number;
  offset?: number;
}): string {
  const safeLimit =
    typeof options.limit === "number" && Number.isInteger(options.limit) && options.limit >= 1
      ? Math.min(options.limit, PUBLIC_DIRECTORY_MAX_LIMIT)
      : PUBLIC_DIRECTORY_PAGE_SIZE;
  const safeOffset =
    typeof options.offset === "number" && Number.isInteger(options.offset) && options.offset >= 0
      ? options.offset
      : 0;

  const params: string[] = [`limit=${String(safeLimit)}`, `offset=${String(safeOffset)}`];
  const trimmedQ = typeof options.q === "string" ? options.q.trim() : "";
  if (trimmedQ !== "") {
    params.push(`q=${encodeURIComponent(trimmedQ)}`);
  }
  return `public/restaurants?${params.join("&")}`;
}

export function buildWhatsAppUrl(whatsapp: string): string | null {
  const compact = whatsapp.replace(/\s+/g, "");
  if (!COLOMBIA_WHATSAPP_PATTERN.test(compact)) {
    return null;
  }
  const digits = compact.slice(1);
  return `https://wa.me/${digits}?text=${encodeURIComponent(WHATSAPP_INITIAL_TEXT)}`;
}

export function publicDirectoryEmptyMessage(activeQuery: string): string {
  const trimmed = activeQuery.trim();
  if (trimmed !== "") {
    return `Sin resultados para "${trimmed}"`;
  }
  return PUBLIC_DIRECTORY_EMPTY_MESSAGE;
}

export function resolvePublicDirectoryError(err: unknown): string {
  if (err instanceof ProxyError && err.status === 429) {
    return PUBLIC_DIRECTORY_RATE_LIMIT_MESSAGE;
  }
  return PUBLIC_DIRECTORY_ERROR_MESSAGE;
}

function isPublicRestaurantItem(value: unknown): value is PublicRestaurantItem {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const record = value as Record<string, unknown>;
  return (
    typeof record["tradeName"] === "string" &&
    typeof record["branchName"] === "string" &&
    (typeof record["neighborhood"] === "string" || record["neighborhood"] === null) &&
    typeof record["whatsapp"] === "string"
  );
}

export async function fetchPublicDirectoryPage(options: {
  q?: string;
  limit?: number;
  offset?: number;
}): Promise<PublicRestaurantDirectoryPage> {
  const path = buildPublicDirectoryPath(options);
  const raw = await callProxy<Partial<PublicRestaurantDirectoryPage>>(path, "GET");
  const rawItems: unknown[] = Array.isArray(raw.items) ? raw.items : [];
  // Lista blanca estricta en cliente: solo tradeName, branchName, neighborhood y whatsapp.
  const items: PublicRestaurantItem[] = rawItems.filter(isPublicRestaurantItem).map((item) => ({
    tradeName: item.tradeName,
    branchName: item.branchName,
    neighborhood: item.neighborhood,
    whatsapp: item.whatsapp,
  }));

  return {
    items,
    total: typeof raw.total === "number" && raw.total >= 0 ? raw.total : items.length,
    limit: typeof raw.limit === "number" && raw.limit >= 1 ? raw.limit : PUBLIC_DIRECTORY_PAGE_SIZE,
    offset: typeof raw.offset === "number" && raw.offset >= 0 ? raw.offset : 0,
  };
}

export function normalizeAndValidateClientPublicPhone(
  raw: string,
): { ok: true; value: string } | { ok: false; message: string } {
  const compact = raw.replace(/\s+/g, "");
  if (!COLOMBIA_WHATSAPP_PATTERN.test(compact)) {
    return { ok: false, message: PUBLIC_PHONE_INVALID_MESSAGE };
  }
  return { ok: true, value: compact };
}

export function canEditBranchPublicPhone(branch: { membershipRole?: string } | undefined): boolean {
  return branch?.membershipRole === "OWNER";
}

export function resolvePublicPhoneSaveError(err: unknown): string {
  if (err instanceof ProxyError) {
    if (err.status === 422) {
      return err.message;
    }
    if (err.status === 404) {
      return PUBLIC_PHONE_FORBIDDEN_MESSAGE;
    }
    if (err.status === 429) {
      return PUBLIC_DIRECTORY_RATE_LIMIT_MESSAGE;
    }
  }
  return err instanceof Error && err.message
    ? err.message
    : "No se pudo guardar el WhatsApp público de la sucursal.";
}

export type BranchPublicPhoneSaveResult = {
  publicPhone: string | null;
  publicationAuthorized?: boolean;
};

function publicPhonePath(restaurantId: string, branchId: string): string {
  return `restaurants/${encodeURIComponent(restaurantId)}/branches/${encodeURIComponent(branchId)}/public-phone`;
}

/**
 * Guarda y publica el número. ORDEN 042: solo se llama con la casilla de autorización marcada; el
 * tipo exige `publicationConsent: true` para que no se pueda enviar un número sin autorización.
 */
export async function saveBranchPublicPhone(input: {
  restaurantId: string;
  branchId: string;
  publicPhone: string;
  publicationConsent: true;
}): Promise<BranchPublicPhoneSaveResult> {
  return callProxy<BranchPublicPhoneSaveResult>(
    publicPhonePath(input.restaurantId, input.branchId),
    "PATCH",
    {
      publicPhone: input.publicPhone,
      publicationConsent: true,
    },
  );
}

/** Quita el número: deja de publicarse y la API revoca la autorización vigente. */
export async function clearBranchPublicPhone(input: {
  restaurantId: string;
  branchId: string;
}): Promise<BranchPublicPhoneSaveResult> {
  return callProxy<BranchPublicPhoneSaveResult>(
    publicPhonePath(input.restaurantId, input.branchId),
    "PATCH",
    { publicPhone: "" },
  );
}
