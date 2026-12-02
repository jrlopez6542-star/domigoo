import { createHash } from "node:crypto";
import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { APP_ENV, type AppEnv } from "../config/env.js";
import { readTransactionalEmailConfig, type TransactionalEmailConfig } from "./email.config.js";
import { scrubSecrets, TransactionalEmailError, type EmailErrorCode } from "./email.errors.js";
import {
  renderTransactionalEmailTemplate,
  type TransactionalEmailTemplateInput,
} from "./email-templates.js";
import { EMAIL_SENDER, type EmailSenderPort } from "./email-sender.port.js";
import {
  normalizeRecipients,
  redactEmailAddress,
  validateIdempotencyKey,
} from "./email.validation.js";

export type SendTransactionalEmailRequest = {
  readonly to: string | readonly string[];
  readonly content: TransactionalEmailTemplateInput;
  readonly idempotencyKey?: string;
};

export type TransactionalEmailResult =
  | {
      readonly status: "sent";
      readonly provider: "recording" | "resend";
      readonly messageId: string;
      readonly template: TransactionalEmailTemplateInput["template"];
    }
  | {
      readonly status: "deduplicated";
      readonly provider: "recording" | "resend";
      readonly messageId: string;
      readonly template: TransactionalEmailTemplateInput["template"];
    }
  | {
      readonly status: "skipped";
      readonly reason: "disabled" | "missing_config";
      readonly template: TransactionalEmailTemplateInput["template"];
    }
  | {
      readonly status: "failed";
      readonly errorCode: EmailErrorCode;
      readonly message: string;
      readonly template: TransactionalEmailTemplateInput["template"];
    };

export type EmailServiceRuntimeOptions = {
  readonly configProvider?: () => TransactionalEmailConfig;
  readonly now?: () => number;
  readonly dedupTtlMs?: number;
  readonly maxDedupEntries?: number;
  readonly rateLimitWindowMs?: number;
  readonly rateLimitMaxPerRecipient?: number;
};

export const EMAIL_SERVICE_OPTIONS = Symbol("EMAIL_SERVICE_OPTIONS");

const DEFAULT_DEDUP_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_DEDUP_ENTRIES = 5_000;
const DEFAULT_RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const DEFAULT_RATE_LIMIT_MAX_PER_RECIPIENT = 5;

type DedupRecord = {
  readonly messageId: string;
  readonly provider: "recording" | "resend";
  readonly expiresAt: number;
};

@Injectable()
export class TransactionalEmailService {
  private readonly logger = new Logger(TransactionalEmailService.name);
  private readonly configProvider: () => TransactionalEmailConfig;
  private readonly now: () => number;
  private readonly dedupTtlMs: number;
  private readonly maxDedupEntries: number;
  private readonly rateLimitWindowMs: number;
  private readonly rateLimitMaxPerRecipient: number;
  private readonly dedupCache = new Map<string, DedupRecord>();
  private readonly recipientWindows = new Map<string, number[]>();

  constructor(
    @Inject(EMAIL_SENDER) private readonly sender: EmailSenderPort,
    @Optional() @Inject(APP_ENV) private readonly env?: Pick<AppEnv, "appName">,
    @Optional() @Inject(EMAIL_SERVICE_OPTIONS) options?: EmailServiceRuntimeOptions,
  ) {
    this.configProvider = options?.configProvider ?? (() => readTransactionalEmailConfig());
    this.now = options?.now ?? (() => Date.now());
    this.dedupTtlMs = options?.dedupTtlMs ?? DEFAULT_DEDUP_TTL_MS;
    this.maxDedupEntries = options?.maxDedupEntries ?? DEFAULT_MAX_DEDUP_ENTRIES;
    this.rateLimitWindowMs = options?.rateLimitWindowMs ?? DEFAULT_RATE_LIMIT_WINDOW_MS;
    this.rateLimitMaxPerRecipient =
      options?.rateLimitMaxPerRecipient ?? DEFAULT_RATE_LIMIT_MAX_PER_RECIPIENT;
  }

  async send(request: SendTransactionalEmailRequest): Promise<TransactionalEmailResult> {
    const template = request.content.template;
    const config = this.configProvider();
    if (!config.ready) {
      if (config.reason === "missing_config") {
        this.logger.warn(
          JSON.stringify({
            event: "email.skipped",
            reason: "missing_config",
            template,
            missing: config.missing,
          }),
        );
      } else {
        this.logger.debug(
          JSON.stringify({
            event: "email.skipped",
            reason: "disabled",
            template,
          }),
        );
      }
      return {
        status: "skipped",
        reason: config.reason,
        template,
      };
    }

    const recipients = normalizeRecipients(request.to);
    if (recipients === null) {
      return this.failSafe(
        template,
        "EMAIL_INVALID_RECIPIENT",
        "Destinatario de correo inválido o fuera del límite transaccional permitido",
      );
    }

    const idempotencyKey = validateIdempotencyKey(request.idempotencyKey);
    if (idempotencyKey === null) {
      return this.failSafe(
        template,
        "EMAIL_INVALID_TEMPLATE_INPUT",
        "La clave de idempotencia de correo tiene un formato inválido",
      );
    }

    const nowMs = this.now();
    this.pruneExpiredDedup(nowMs);
    if (idempotencyKey !== undefined) {
      const cached = this.dedupCache.get(idempotencyKey);
      if (cached !== undefined && cached.expiresAt > nowMs) {
        this.logger.log(
          JSON.stringify({
            event: "email.deduplicated",
            template,
            provider: cached.provider,
            messageId: cached.messageId,
            recipientCount: recipients.length,
            recipients: recipients.map(redactEmailAddress),
            idempotencyKeyHash: hashIdempotencyKey(idempotencyKey),
          }),
        );
        return {
          status: "deduplicated",
          provider: cached.provider,
          messageId: cached.messageId,
          template,
        };
      }
    }

    let rendered;
    try {
      rendered = renderTransactionalEmailTemplate(request.content, this.env?.appName ?? "DOMIGOO");
    } catch (error) {
      const code =
        error instanceof TransactionalEmailError ? error.code : "EMAIL_INVALID_TEMPLATE_INPUT";
      const message =
        error instanceof Error ? error.message : "Datos inválidos para la plantilla de correo";
      return this.failSafe(template, code, message, [config.apiKey]);
    }

    if (!this.checkAndRecordRateLimit(recipients, nowMs)) {
      return this.failSafe(
        template,
        "EMAIL_RATE_LIMITED",
        "Se superó el límite de envíos transaccionales para uno de los destinatarios",
      );
    }

    try {
      const transportResult = await this.sender.send({
        from: config.fromEmail,
        to: recipients,
        subject: rendered.subject,
        html: rendered.html,
        text: rendered.text,
        template: rendered.template,
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      });

      if (transportResult.status === "skipped") {
        this.logger.warn(
          JSON.stringify({
            event: "email.skipped",
            reason: transportResult.reason,
            template,
            provider: transportResult.provider,
          }),
        );
        return {
          status: "skipped",
          reason: transportResult.reason,
          template,
        };
      }

      if (idempotencyKey !== undefined) {
        this.rememberDedup(idempotencyKey, {
          messageId: transportResult.messageId,
          provider: transportResult.provider,
          expiresAt: nowMs + this.dedupTtlMs,
        });
      }

      this.logger.log(
        JSON.stringify({
          event: "email.sent",
          template,
          provider: transportResult.provider,
          messageId: transportResult.messageId,
          recipientCount: recipients.length,
          recipients: recipients.map(redactEmailAddress),
          ...(idempotencyKey !== undefined
            ? { idempotencyKeyHash: hashIdempotencyKey(idempotencyKey) }
            : {}),
        }),
      );

      return {
        status: "sent",
        provider: transportResult.provider,
        messageId: transportResult.messageId,
        template,
      };
    } catch (error) {
      const code = error instanceof TransactionalEmailError ? error.code : "EMAIL_PROVIDER_ERROR";
      const rawMessage =
        error instanceof Error ? error.message : "Error desconocido del proveedor de correo";
      return this.failSafe(template, code, rawMessage, [config.apiKey], recipients);
    }
  }

  private failSafe(
    template: TransactionalEmailTemplateInput["template"],
    errorCode: EmailErrorCode,
    rawMessage: string,
    secrets: readonly string[] = [],
    recipients: readonly string[] = [],
  ): TransactionalEmailResult {
    const safeMessage = scrubSecrets(rawMessage, secrets);
    this.logger.warn(
      JSON.stringify({
        event: "email.failed",
        template,
        errorCode,
        provider: this.sender.provider,
        ...(recipients.length > 0 ? { recipients: recipients.map(redactEmailAddress) } : {}),
        message: safeMessage,
      }),
    );
    return {
      status: "failed",
      errorCode,
      message: safeMessage,
      template,
    };
  }

  private pruneExpiredDedup(nowMs: number): void {
    for (const [key, entry] of this.dedupCache.entries()) {
      if (entry.expiresAt <= nowMs) {
        this.dedupCache.delete(key);
      }
    }
  }

  private rememberDedup(key: string, entry: DedupRecord): void {
    if (this.dedupCache.size >= this.maxDedupEntries) {
      const oldestKey = this.dedupCache.keys().next().value;
      if (typeof oldestKey === "string") {
        this.dedupCache.delete(oldestKey);
      }
    }
    this.dedupCache.set(key, entry);
  }

  private checkAndRecordRateLimit(recipients: readonly string[], nowMs: number): boolean {
    const cutoff = nowMs - this.rateLimitWindowMs;
    const prunedByRecipient = new Map<string, number[]>();

    for (const recipient of recipients) {
      const existing = this.recipientWindows.get(recipient) ?? [];
      const active = existing.filter((ts) => ts > cutoff);
      if (active.length >= this.rateLimitMaxPerRecipient) {
        this.recipientWindows.set(recipient, active);
        return false;
      }
      prunedByRecipient.set(recipient, active);
    }

    for (const [recipient, active] of prunedByRecipient.entries()) {
      active.push(nowMs);
      this.recipientWindows.set(recipient, active);
    }
    return true;
  }
}

function hashIdempotencyKey(key: string): string {
  return createHash("sha256").update(key).digest("hex").slice(0, 12);
}
