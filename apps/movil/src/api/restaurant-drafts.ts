import type { FetchLike } from "./client";

type UnknownRecord = Record<string, unknown>;

/** Mismos medios que ofrece el portal web del restaurante al crear un domicilio. */
export const paymentMethods = { CASH: "Efectivo", TRANSFER: "Transferencia" } as const;
export type PaymentMethod = keyof typeof paymentMethods;

export type DraftBranch = { id: string; label: string };
export type DraftInput = {
  branchId: string;
  foodAmountCop: number;
  deliveryFeeCop: number;
  paymentMethod: PaymentMethod;
};
export type SavedDraft = { id: string; referenceCode: string | null };

export class DraftError extends Error {
  /** unknown-result: la solicitud pudo llegar; no reintentar sin revisar el listado. */
  readonly kind: "access" | "invalid" | "unavailable" | "unknown-result";
  constructor(kind: DraftError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REFERENCE = /^[A-Z0-9][A-Z0-9-]{0,39}$/i;
const MAX_COP = 2_147_483_647;

/** Pesos enteros escritos sin puntos, comas ni signos. */
export function copInteger(input: string): number | null {
  const value = input.trim();
  if (!/^[0-9]{1,10}$/.test(value)) return null;
  const amount = Number(value);
  return Number.isSafeInteger(amount) && amount <= MAX_COP ? amount : null;
}

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : null;
}

/** Solo sucursales activas de restaurantes activos: las mismas que el API acepta para borradores. */
export function readDraftBranches(payload: unknown): DraftBranch[] {
  const rows = record(payload)?.["branches"];
  if (!Array.isArray(rows)) throw new DraftError("invalid");
  return rows.slice(0, 50).flatMap((value: unknown) => {
    const row = record(value);
    const id = row?.["id"];
    const name = text(row?.["name"], 160);
    const establishment = text(row?.["establishmentName"], 160);
    const role = row?.["membershipRole"];
    if (
      typeof id !== "string" ||
      !UUID.test(id) ||
      !name ||
      row?.["status"] !== "ACTIVE" ||
      row["restaurantStatus"] !== "ACTIVE" ||
      (role !== "OWNER" && role !== "MANAGER" && role !== "OPERATOR")
    ) {
      return [];
    }
    return [
      { id, label: establishment && establishment !== name ? `${establishment} · ${name}` : name },
    ];
  });
}

export class RestaurantDraftsClient {
  constructor(
    private readonly apiOrigin: string,
    private readonly readToken: () => Promise<string | null>,
    private readonly fetchImpl: FetchLike = (input, init) => {
      const options: RequestInit & { formData?: unknown } = { ...(init ?? {}) };
      delete options.formData;
      return fetch(input, { ...options, redirect: "error" });
    },
    private readonly options: Readonly<{ allowPrivateLab?: boolean }> = {},
  ) {}

  private allowedOrigin(): boolean {
    const https = /^https:\/\/(?:\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[0-9]+)?$/i.test(this.apiOrigin);
    const approvedLab =
      this.options.allowPrivateLab === true && this.apiOrigin === "http://127.0.0.1:18101";
    return https || approvedLab;
  }

  async branches(signal?: AbortSignal): Promise<DraftBranch[]> {
    if (!this.allowedOrigin()) throw new DraftError("unavailable");
    const token = await this.readToken();
    if (!token) throw new DraftError("access");
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await this.fetchImpl(this.apiOrigin + "/v1/branches/mine", {
        method: "GET",
        headers: { accept: "application/json", authorization: "Bearer " + token },
        ...(signal ? { signal } : {}),
      });
    } catch {
      throw new DraftError("unavailable");
    }
    if ([401, 403, 404].includes(response.status)) throw new DraftError("access");
    if (!response.ok) throw new DraftError("unavailable");
    const payload: unknown = await response.json().catch(() => null);
    if (signal?.aborted || (await this.readToken()) !== token) throw new DraftError("access");
    return readDraftBranches(payload);
  }

  /** POST /v1/orders: solo crea el borrador. Publicar exige destino en mapa y aviso al cliente. */
  async create(input: DraftInput): Promise<SavedDraft> {
    if (
      !UUID.test(input.branchId) ||
      !Object.hasOwn(paymentMethods, input.paymentMethod) ||
      !Number.isSafeInteger(input.foodAmountCop) ||
      !Number.isSafeInteger(input.deliveryFeeCop) ||
      input.foodAmountCop < 0 ||
      input.deliveryFeeCop < 0 ||
      input.foodAmountCop > MAX_COP ||
      input.deliveryFeeCop > MAX_COP
    ) {
      throw new DraftError("invalid");
    }
    if (!this.allowedOrigin()) throw new DraftError("unavailable");
    const token = await this.readToken();
    if (!token) throw new DraftError("access");
    const controller = new AbortController();
    const timer = setTimeout(() => {
      controller.abort();
    }, 10000);
    let response: Awaited<ReturnType<FetchLike>>;
    try {
      response = await this.fetchImpl(this.apiOrigin + "/v1/orders", {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          authorization: "Bearer " + token,
        },
        body: JSON.stringify({
          branchId: input.branchId,
          foodAmountCop: input.foodAmountCop,
          deliveryFeeCop: input.deliveryFeeCop,
          paymentMethod: input.paymentMethod,
        }),
        signal: controller.signal,
      });
    } catch {
      throw new DraftError("unknown-result");
    } finally {
      clearTimeout(timer);
    }
    if ([401, 403, 404].includes(response.status)) throw new DraftError("access");
    if (response.status === 400 || response.status === 422) throw new DraftError("invalid");
    if (!response.ok) throw new DraftError("unknown-result");
    const created = record(await response.json().catch(() => null));
    const id = created?.["id"];
    if (typeof id !== "string" || !UUID.test(id) || created?.["status"] !== "DRAFT") {
      throw new DraftError("unknown-result");
    }
    const reference = created["referenceCode"];
    return {
      id,
      referenceCode: typeof reference === "string" && REFERENCE.test(reference) ? reference : null,
    };
  }
}
