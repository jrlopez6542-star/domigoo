import { createPrivateKey, sign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";

export type PushMessage = {
  token: string;
  template: string;
  payload: Record<string, unknown>;
  eventId?: string;
};
export interface PushSender {
  readonly enabled?: boolean;
  send(message: PushMessage): Promise<void>;
}
export const PUSH_SENDER = Symbol("PUSH_SENDER");
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
type Env = NodeJS.ProcessEnv;

export class RecordingPushSender implements PushSender {
  readonly sent: PushMessage[] = [];
  private nextFailureCount = 0;
  failNext(times: number): void {
    this.nextFailureCount = times;
  }
  clear(): void {
    this.sent.length = 0;
  }
  send(message: PushMessage): Promise<void> {
    if (this.nextFailureCount > 0) {
      this.nextFailureCount -= 1;
      return Promise.reject(new Error("Fallo simulado en envio push"));
    }
    this.sent.push(message);
    return Promise.resolve();
  }
}
export class InvalidPushTokenError extends Error {
  constructor() {
    super("FCM_UNREGISTERED");
  }
}
export class PushDeliveryError extends Error {
  readonly status: number;
  retryAfterSeconds: number;
  constructor(status: number, retryAfterSeconds = 0) {
    super("FCM_HTTP_" + String(status));
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}
type Account = { client_email: string; private_key: string };
type Transport = typeof fetch;
const TITLES: Record<string, [string, string]> = {
  OFFER_NEW: ["Nueva oferta de domicilio", "ofertas"],
  OFFER_WITHDRAWN: ["Una oferta cambió", "ofertas"],
  ORDER_CANCELLED: ["Un pedido fue cancelado", "pedidos"],
  ORDER_ASSIGNED: ["Domicilio asignado", "pedidos"],
  ORDER_STATUS: ["Tu pedido cambió de estado", "pedidos"],
  ORDER_PICKED_UP: ["Pedido recogido", "pedidos"],
  ORDER_DELIVERED: ["Pedido entregado", "pedidos"],
  VERIFICATION_DECISION: ["Hay una novedad en tu verificación", "cuenta"],
  OPERATIONAL_INCIDENT: ["Hay una novedad operativa", "cuenta"],
  APP_UPDATE: ["Nueva versión de DOMIGOO", "cuenta"],
};
function obj(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}
function b64(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}
function secondsUntil(header: string | null, now: number): number {
  if (!header) return 0;
  const value = /^\d+$/.test(header) ? Number(header) : (Date.parse(header) - now) / 1000;
  return Number.isFinite(value) ? Math.min(86400, Math.max(0, Math.ceil(value))) : 0;
}
export class FcmPushSender implements PushSender {
  private project: string;
  private email: string;
  private key: KeyObject;
  private http: Transport;
  private clock: () => number;
  private cached: { value: string; expiresAt: number } | undefined;
  private pending: Promise<string> | undefined;
  constructor(project: string, account: Account, http: Transport = fetch, clock = Date.now) {
    if (!/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(project)) throw new Error("FCM_PROJECT_ID_INVALID");
    if (!/^[^\s@]+@[^\s@]+\.iam\.gserviceaccount\.com$/.test(account.client_email))
      throw new Error("FCM_SERVICE_ACCOUNT_INVALID");
    this.project = project;
    this.email = account.client_email;
    this.key = createPrivateKey(account.private_key);
    if (this.key.asymmetricKeyType !== "rsa") throw new Error("FCM_RSA_KEY_REQUIRED");
    this.http = http;
    this.clock = clock;
  }
  private async issueAccessToken(): Promise<string> {
    const now = Math.floor(this.clock() / 1000);
    const part =
      b64({ alg: "RS256", typ: "JWT" }) +
      "." +
      b64({
        iss: this.email,
        aud: TOKEN_URL,
        scope: SCOPE,
        iat: now,
        exp: now + 3500,
      });
    const assertion =
      part + "." + sign("RSA-SHA256", Buffer.from(part), this.key).toString("base64url");
    const res = await this.http(TOKEN_URL, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    });
    if (!res.ok) throw new Error("FCM_OAUTH_HTTP_" + String(res.status));
    const value = obj(await res.json());
    if (
      typeof value["access_token"] !== "string" ||
      !value["access_token"] ||
      typeof value["expires_in"] !== "number" ||
      !Number.isFinite(value["expires_in"]) ||
      value["expires_in"] < 1 ||
      value["expires_in"] > 86400
    )
      throw new Error("FCM_OAUTH_INVALID_RESPONSE");
    this.cached = {
      value: value["access_token"],
      expiresAt: this.clock() + value["expires_in"] * 1000,
    };
    return value["access_token"];
  }
  private token(): Promise<string> {
    if (this.cached && this.clock() + 60_000 < this.cached.expiresAt)
      return Promise.resolve(this.cached.value);
    this.pending ??= this.issueAccessToken().finally(() => {
      this.pending = undefined;
    });
    return this.pending;
  }
  private request(accessToken: string, message: PushMessage): Promise<Response> {
    const [title, channel] = TITLES[message.template] ?? [
      "Tienes una novedad en DOMIGOO",
      "cuenta",
    ];
    const template = Object.hasOwn(TITLES, message.template) ? message.template : "GENERIC";
    const id = /^[a-zA-Z0-9_-]{1,80}$/.test(message.eventId ?? "") ? message.eventId : undefined;
    return this.http("https://fcm.googleapis.com/v1/projects/" + this.project + "/messages:send", {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(7000),
      headers: { "content-type": "application/json", authorization: "Bearer " + accessToken },
      body: JSON.stringify({
        message: {
          token: message.token,
          notification: { title: "DOMIGOO", body: title },
          data: { template, ...(id ? { eventId: id } : {}) },
          android: {
            priority: channel === "ofertas" ? "HIGH" : "NORMAL",
            ttl: channel === "ofertas" ? "120s" : "3600s",
            notification: { channel_id: "domigoo_" + channel, ...(id ? { tag: id } : {}) },
          },
        },
      }),
    });
  }
  async send(message: PushMessage): Promise<void> {
    try {
      const used = await this.token();
      let response = await this.request(used, message);
      if (response.status === 401) {
        if (this.cached?.value === used) this.cached = undefined;
        response = await this.request(await this.token(), message);
      }
      if (response.ok) return;
      if (response.status === 404) {
        const error = obj(obj(await response.json().catch(() => ({})))["error"]);
        const details = Array.isArray(error["details"]) ? error["details"] : [];
        if (
          details.some(
            (d) =>
              obj(d)["@type"] === "type.googleapis.com/google.firebase.fcm.v1.FcmError" &&
              obj(d)["errorCode"] === "UNREGISTERED",
          )
        )
          throw new InvalidPushTokenError();
      }
      throw new PushDeliveryError(
        response.status,
        secondsUntil(response.headers.get("retry-after"), this.clock()),
      );
    } catch (error) {
      if (
        error instanceof PushDeliveryError ||
        error instanceof InvalidPushTokenError ||
        (error instanceof Error &&
          /^FCM_OAUTH_(HTTP_[0-9]{3}|INVALID_RESPONSE)$/.test(error.message))
      )
        throw error;
      throw new Error("FCM_TRANSPORT_ERROR", { cause: error });
    }
  }
}
export function createPushSenderFromEnv(env: Env = process.env): PushSender {
  if (env["NODE_ENV"] === "test") return new RecordingPushSender();
  if (env["FCM_ENABLED"] !== "true") return { enabled: false, send: () => Promise.resolve() };
  const path = env["FCM_SERVICE_ACCOUNT_FILE"]?.trim();
  const project = env["FCM_PROJECT_ID"]?.trim();
  if (!path || !project) throw new Error("FCM_CONFIGURATION_REQUIRED");
  try {
    const raw = obj(JSON.parse(readFileSync(path, "utf8")));
    if (
      raw["type"] !== "service_account" ||
      raw["project_id"] !== project ||
      typeof raw["client_email"] !== "string" ||
      typeof raw["private_key"] !== "string"
    )
      throw new Error("FCM_ACCOUNT_JSON_INVALID");
    return new FcmPushSender(project, {
      client_email: raw["client_email"],
      private_key: raw["private_key"],
    });
  } catch {
    throw new Error("FCM_ACCOUNT_INVALID");
  }
}
