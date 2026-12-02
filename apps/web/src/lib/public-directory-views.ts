import { createElement, type ChangeEvent, type FormEvent, type ReactElement } from "react";
import {
  buildWhatsAppUrl,
  canEditBranchPublicPhone,
  PUBLIC_PHONE_CONSENT_LABEL,
  PUBLIC_PHONE_HELPER_TEXT,
  PUBLIC_PHONE_UNAUTHORIZED_NOTICE,
  publicDirectoryEmptyMessage,
  type PublicRestaurantItem,
} from "./public-directory";

export type PublicRestaurantDirectoryViewProps = {
  searchInput: string;
  activeQuery: string;
  items: PublicRestaurantItem[];
  total: number;
  loading: boolean;
  loadingMore: boolean;
  errorMessage: string;
  onSearchInputChange: (value: string) => void;
  onSearchSubmit: (e: FormEvent) => void;
  onClearSearch: () => void;
  onRetry: () => void;
  onLoadMore: () => void;
};

export function PublicRestaurantDirectoryView(
  props: PublicRestaurantDirectoryViewProps,
): ReactElement {
  const {
    searchInput,
    activeQuery,
    items,
    total,
    loading,
    loadingMore,
    errorMessage,
    onSearchInputChange,
    onSearchSubmit,
    onClearSearch,
    onRetry,
    onLoadMore,
  } = props;

  const hasMore = items.length < total;
  const showClear = searchInput.trim() !== "" || activeQuery.trim() !== "";

  return createElement(
    "section",
    {
      className: "dg-card dg-stack",
      "aria-labelledby": "client-directory-title",
      "data-testid": "client-directory-section",
    },
    createElement(
      "div",
      null,
      createElement(
        "span",
        { className: "dg-badge", style: { marginBottom: "8px" } },
        "Directorio · Tocancipá",
      ),
      createElement(
        "h2",
        { id: "client-directory-title", style: { margin: "4px 0 6px" } },
        "Restaurantes con WhatsApp",
      ),
      createElement(
        "p",
        { className: "dg-muted", style: { margin: 0 } },
        "Elige un restaurante activo y escríbele directo por WhatsApp para acordar tu comida.",
      ),
    ),
    createElement(
      "form",
      {
        role: "search",
        className: "dg-directory-search",
        "data-testid": "directory-search-form",
        onSubmit: onSearchSubmit,
      },
      createElement(
        "label",
        {
          className: "dg-field dg-directory-search-field",
          htmlFor: "directory-search-input",
        },
        createElement("span", null, "Buscar restaurante, sede o barrio"),
        createElement("input", {
          id: "directory-search-input",
          className: "dg-input",
          type: "search",
          value: searchInput,
          onChange: (e: ChangeEvent<HTMLInputElement>) => {
            onSearchInputChange(e.target.value);
          },
          placeholder: "Ej. asados, centro...",
        }),
      ),
      createElement(
        "div",
        { className: "dg-btn-row dg-directory-search-actions" },
        createElement(
          "button",
          {
            type: "submit",
            className: "dg-btn",
            "data-testid": "directory-search-btn",
            disabled: loading,
          },
          loading ? "Buscando..." : "Buscar",
        ),
        showClear
          ? createElement(
              "button",
              {
                type: "button",
                className: "dg-btn dg-btn--secondary",
                "data-testid": "directory-clear-btn",
                disabled: loading,
                onClick: onClearSearch,
              },
              "Limpiar",
            )
          : null,
      ),
    ),
    loading && items.length === 0
      ? createElement(
          "div",
          {
            role: "status",
            className: "dg-alert dg-alert--info",
            "data-testid": "directory-loading",
            style: { marginBottom: 0 },
          },
          "Cargando restaurantes disponibles...",
        )
      : null,
    errorMessage !== ""
      ? createElement(
          "div",
          {
            role: "alert",
            className: "dg-alert dg-alert--error dg-directory-error",
            "data-testid": "directory-error",
            style: { marginBottom: 0 },
          },
          createElement("p", { style: { margin: 0 } }, errorMessage),
          createElement(
            "button",
            {
              type: "button",
              className: "dg-btn dg-btn--secondary",
              "data-testid": "directory-retry-btn",
              onClick: onRetry,
            },
            "Reintentar",
          ),
        )
      : null,
    !loading && errorMessage === "" && items.length === 0
      ? createElement(
          "div",
          {
            role: "status",
            className: "dg-alert dg-alert--info",
            "data-testid": "directory-empty",
            style: { marginBottom: 0 },
          },
          publicDirectoryEmptyMessage(activeQuery),
        )
      : null,
    items.length > 0
      ? createElement(
          "ul",
          { className: "dg-directory-list", "data-testid": "directory-list" },
          items.map((item, idx) => {
            const waUrl = buildWhatsAppUrl(item.whatsapp);
            const hasNeighborhood = item.neighborhood !== null && item.neighborhood.trim() !== "";
            return createElement(
              "li",
              {
                key: `${item.tradeName}::${item.branchName}::${String(idx)}`,
                className: "dg-directory-card",
                "data-testid": "directory-item",
              },
              createElement(
                "div",
                { className: "dg-directory-meta" },
                createElement("h3", { className: "dg-directory-title" }, item.tradeName),
                createElement("p", { className: "dg-directory-branch" }, item.branchName),
                hasNeighborhood
                  ? createElement(
                      "p",
                      {
                        className: "dg-directory-neighborhood",
                        "data-testid": "directory-neighborhood",
                      },
                      item.neighborhood,
                    )
                  : null,
              ),
              waUrl !== null
                ? createElement(
                    "a",
                    {
                      href: waUrl,
                      target: "_blank",
                      rel: "noopener noreferrer",
                      className: "dg-btn dg-btn--accent dg-directory-wa-btn",
                      "data-testid": "directory-whatsapp-link",
                    },
                    "Escribir por WhatsApp",
                  )
                : null,
            );
          }),
        )
      : null,
    items.length > 0 && hasMore
      ? createElement(
          "div",
          { className: "dg-directory-footer" },
          createElement(
            "p",
            { className: "dg-muted", style: { margin: 0 } },
            `Mostrando ${String(items.length)} de ${String(total)}`,
          ),
          createElement(
            "button",
            {
              type: "button",
              className: "dg-btn dg-btn--secondary",
              "data-testid": "directory-load-more-btn",
              disabled: loadingMore,
              onClick: onLoadMore,
            },
            loadingMore ? "Cargando más..." : "Ver más",
          ),
        )
      : null,
  );
}

export type BranchPublicPhoneViewProps = {
  branchName: string;
  publicPhone: string | null | undefined;
  membershipRole?: "OWNER" | "MANAGER" | "OPERATOR" | undefined;
  inputValue: string;
  saving: boolean;
  clearing: boolean;
  errorMessage: string;
  successMessage: string;
  onInputChange: (value: string) => void;
  onSubmit: (e: FormEvent) => void;
  onClear: () => void;
  /** ORDEN 042: el número guardado tiene autorización de publicación vigente (dato del servidor). */
  publicationAuthorized?: boolean;
  /** ORDEN 042: estado de la casilla de autorización expresa (nunca marcada por defecto). */
  publicationConsent?: boolean;
  onConsentChange?: (checked: boolean) => void;
};

export function BranchPublicPhoneView(props: BranchPublicPhoneViewProps): ReactElement {
  const {
    branchName,
    publicPhone,
    membershipRole,
    inputValue,
    saving,
    clearing,
    errorMessage,
    successMessage,
    onInputChange,
    onSubmit,
    onClear,
    publicationAuthorized = false,
    publicationConsent = false,
    onConsentChange,
  } = props;
  const hasUnauthorizedNumber = Boolean(publicPhone) && !publicationAuthorized;

  const isOwner = canEditBranchPublicPhone(
    membershipRole === undefined ? undefined : { membershipRole },
  );

  if (!isOwner) {
    return createElement(
      "div",
      {
        className: "dg-public-phone-box dg-stack",
        "data-testid": "branch-public-phone-section",
      },
      createElement(
        "div",
        { className: "dg-stack", "data-testid": "branch-public-phone-readonly" },
        createElement(
          "h3",
          { style: { margin: 0, fontSize: "1rem" } },
          `WhatsApp público de la sucursal (${branchName})`,
        ),
        createElement(
          "p",
          { className: "dg-muted", style: { margin: 0 } },
          publicPhone
            ? `WhatsApp público configurado: ${publicPhone}`
            : "Esta sucursal aún no tiene WhatsApp público configurado.",
        ),
        hasUnauthorizedNumber
          ? createElement(
              "p",
              {
                className: "dg-muted",
                style: { margin: 0 },
                "data-testid": "branch-public-phone-unauthorized",
              },
              PUBLIC_PHONE_UNAUTHORIZED_NOTICE,
            )
          : null,
        createElement(
          "p",
          { className: "dg-muted", style: { margin: 0 } },
          "Solo el dueño del restaurante puede configurar o quitar este número.",
        ),
      ),
    );
  }

  return createElement(
    "div",
    {
      className: "dg-public-phone-box dg-stack",
      "data-testid": "branch-public-phone-section",
    },
    createElement(
      "form",
      {
        className: "dg-stack",
        "data-testid": "branch-public-phone-form",
        onSubmit,
        noValidate: true,
      },
      createElement(
        "label",
        { className: "dg-field", htmlFor: "branch-public-phone-input" },
        createElement("span", null, `WhatsApp público de la sucursal (${branchName})`),
        createElement("input", {
          id: "branch-public-phone-input",
          className: "dg-input",
          type: "tel",
          inputMode: "tel",
          value: inputValue,
          onChange: (e: ChangeEvent<HTMLInputElement>) => {
            onInputChange(e.target.value);
          },
          placeholder: "+57 300 123 4567",
          "aria-describedby": "branch-public-phone-help",
        }),
        createElement(
          "span",
          { id: "branch-public-phone-help", className: "dg-muted" },
          PUBLIC_PHONE_HELPER_TEXT,
        ),
      ),
      hasUnauthorizedNumber
        ? createElement(
            "div",
            {
              role: "note",
              className: "dg-alert dg-alert--info",
              "data-testid": "branch-public-phone-unauthorized",
              style: { marginBottom: 0 },
            },
            PUBLIC_PHONE_UNAUTHORIZED_NOTICE,
          )
        : null,
      createElement(
        "div",
        { className: "dg-check-group", "data-testid": "branch-public-phone-consent" },
        createElement(
          "label",
          { className: "dg-check-row dg-check-row--touch" },
          createElement("input", {
            type: "checkbox",
            name: "publicationConsent",
            "data-testid": "branch-public-phone-consent-checkbox",
            checked: publicationConsent,
            onChange: (e: ChangeEvent<HTMLInputElement>) => {
              onConsentChange?.(e.target.checked);
            },
          }),
          createElement("span", null, PUBLIC_PHONE_CONSENT_LABEL),
        ),
      ),
      createElement(
        "div",
        { className: "dg-btn-row" },
        createElement(
          "button",
          {
            type: "submit",
            className: "dg-btn",
            "data-testid": "save-public-phone-btn",
            disabled: saving || clearing,
          },
          saving ? "Guardando..." : "Guardar",
        ),
        createElement(
          "button",
          {
            type: "button",
            className: "dg-btn dg-btn--secondary",
            "data-testid": "clear-public-phone-btn",
            disabled: saving || clearing,
            onClick: onClear,
          },
          clearing ? "Quitando..." : "Quitar",
        ),
      ),
      errorMessage !== ""
        ? createElement(
            "div",
            {
              role: "alert",
              className: "dg-alert dg-alert--error",
              "data-testid": "branch-public-phone-error",
              style: { marginBottom: 0 },
            },
            errorMessage,
          )
        : null,
      successMessage !== ""
        ? createElement(
            "div",
            {
              role: "status",
              className: "dg-alert dg-alert--success",
              "data-testid": "branch-public-phone-success",
              style: { marginBottom: 0 },
            },
            successMessage,
          )
        : null,
    ),
  );
}
