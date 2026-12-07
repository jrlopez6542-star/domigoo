import type { FetchLike } from "./client";

type UnknownRecord = Record<string, unknown>;

export type RestaurantOrderSummary = {
  id: string;
  referenceCode: string;
  status: string;
  branchName: string;
  createdAt: string;
};

export type RestaurantOrderDetail = {
  referenceCode: string;
  status: string;
  events: Array<{ toStatus: string; createdAt: string }>;
};

export class RestaurantOrdersError extends Error {
  readonly kind: "access" | "unavailable" | "invalid";
  constructor(kind: RestaurantOrdersError["kind"]) {
    super(kind);
    this.kind = kind;
  }
}

function record(value: unknown): UnknownRecord | null {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as UnknownRecord)
    : null;
}

const UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const REFERENCE = /^[A-Z0-9][A-Z0-9-]{0,39}$/i;
const STATUS = /^[A-Z][A-Z0-9_]{0,47}$/;

function text(value: unknown, max: number): string | null {
  return typeof value === "string" && value.trim().length > 0 && value.length <= max
    ? value.trim()
    : null;
}

function date(value: unknown): string | null {
  return typeof value === "string" && value.length <= 40 && Number.isFinite(Date.parse(value))
    ? value
    : null;
}

function readSummary(value: unknown): RestaurantOrderSummary | null {
  const row = record(value);
  if (!row) return null;
  const { id, referenceCode, status } = row;
  const branchName = text(row["branchName"], 160);
  const createdAt = date(row["createdAt"]);
  return typeof id === "string" &&
    UUID.test(id) &&
    typeof referenceCode === "string" &&
    REFERENCE.test(referenceCode) &&
    typeof status === "string" &&
    STATUS.test(status) &&
    branchName &&
    createdAt
    ? { id, referenceCode, status, branchName, createdAt }
    : null;
}

function readDetail(value: unknown, summary: RestaurantOrderSummary): RestaurantOrderDetail {
  const order = record(value);
  if (
    !order ||
    order["id"] !== summary.id ||
    order["referenceCode"] !== summary.referenceCode ||
    Object.hasOwn(order, "assignedCourierId") ||
    Object.hasOwn(order, "deliveryFeeSetById") ||
    !Number.isSafeInteger(order["foodAmountCop"]) ||
    !Object.hasOwn(order, "cancelReasonCode")
  ) {
    throw new RestaurantOrdersError("invalid");
  }
  const { status, events } = order;
  if (typeof status !== "string" || !STATUS.test(status) || !Array.isArray(events)) {
    throw new RestaurantOrdersError("invalid");
  }
  return {
    referenceCode: summary.referenceCode,
    status,
    // No actor, labels del cuerpo, PIN, información del destinatario ni información de pago.
    events: events
      .slice(-20)
      .reverse()
      .flatMap((value: unknown) => {
        const item = record(value);
        const toStatus = item?.["toStatus"];
        const createdAt = date(item?.["createdAt"]);
        return typeof toStatus === "string" && STATUS.test(toStatus) && createdAt
          ? [{ toStatus, createdAt }]
          : [];
      }),
  };
}

/** Reuse the configured API origin and the existing active SecureStore session provider. */
export class RestaurantOrdersClient {
  private generation = 0;
  private listed: { token: string; orders: Map<string, RestaurantOrderSummary> } | null = null;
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

  private async request(
    path: string,
    token: string,
    externalSignal?: AbortSignal,
  ): Promise<unknown> {
    const https = /^https:\/\/(?:\[[a-f0-9:]+\]|[a-z0-9.-]+)(?::[0-9]+)?$/i.test(this.apiOrigin);
    const approvedLab =
      this.options.allowPrivateLab === true && this.apiOrigin === "http://127.0.0.1:18101";
    if (!https && !approvedLab) {
      throw new RestaurantOrdersError("unavailable");
    }
    const controller = new AbortController();
    const abort = () => {
      controller.abort();
    };
    if (externalSignal?.aborted) abort();
    externalSignal?.addEventListener("abort", abort, { once: true });
    const timer = setTimeout(abort, 8000);
    try {
      const response = await this.fetchImpl(this.apiOrigin + path, {
        method: "GET",
        headers: { accept: "application/json", authorization: "Bearer " + token },
        signal: controller.signal,
      });
      if ([401, 403, 404].includes(response.status)) throw new RestaurantOrdersError("access");
      if (!response.ok) throw new RestaurantOrdersError("unavailable");
      return await response.json();
    } catch (error) {
      if (error instanceof RestaurantOrdersError) throw error;
      throw new RestaurantOrdersError("unavailable");
    } finally {
      clearTimeout(timer);
      externalSignal?.removeEventListener("abort", abort);
    }
  }

  async list(signal?: AbortSignal): Promise<RestaurantOrderSummary[]> {
    const generation = ++this.generation;
    this.listed = null;
    const token = await this.readToken();
    if (!token) throw new RestaurantOrdersError("access");
    const data = record(await this.request("/v1/orders/mine", token, signal));
    if (!data || data["role"] !== "RESTAURANT") throw new RestaurantOrdersError("access");
    if (!Array.isArray(data["orders"])) throw new RestaurantOrdersError("invalid");
    if (signal?.aborted || (await this.readToken()) !== token || generation !== this.generation) {
      throw new RestaurantOrdersError("access");
    }
    const orders = data["orders"].slice(0, 100).map(readSummary);
    if (orders.some((item) => item === null)) throw new RestaurantOrdersError("invalid");
    const projected = orders.filter((item): item is RestaurantOrderSummary => item !== null);
    this.listed = { token, orders: new Map(projected.map((item) => [item.id, { ...item }])) };
    return projected;
  }

  async detail(orderId: string, signal?: AbortSignal): Promise<RestaurantOrderDetail> {
    const current = this.listed;
    const token = await this.readToken();
    const summary = current?.orders.get(orderId);
    if (!token || current?.token !== token || !summary) throw new RestaurantOrdersError("access");
    const payload = await this.request("/v1/orders/" + encodeURIComponent(orderId), token, signal);
    if (signal?.aborted || this.listed !== current || (await this.readToken()) !== token) {
      throw new RestaurantOrdersError("access");
    }
    return readDetail(payload, summary);
  }
}
