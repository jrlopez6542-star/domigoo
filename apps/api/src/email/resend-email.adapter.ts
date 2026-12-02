import { Resend, type CreateEmailOptions, type CreateEmailRequestOptions } from "resend";
import { readTransactionalEmailConfig } from "./email.config.js";
import { TransactionalEmailError } from "./email.errors.js";
import {
  DisabledEmailSender,
  type EmailSenderPort,
  type EmailTransportResult,
  type TransactionalEmailMessage,
} from "./email-sender.port.js";

export interface ResendEmailsClient {
  send(
    payload: CreateEmailOptions,
    options?: CreateEmailRequestOptions,
  ): Promise<{
    data: { id: string } | null;
    error: { message: string; name?: string; statusCode?: number | null } | null;
  }>;
}

export class ResendEmailSender implements EmailSenderPort {
  readonly provider = "resend" as const;
  private readonly apiKeyForScrubbing: string;
  private readonly emailsClient: ResendEmailsClient;

  constructor(options: { apiKey: string; client?: ResendEmailsClient }) {
    const trimmedKey = options.apiKey.trim();
    if (trimmedKey === "") {
      throw new TransactionalEmailError(
        "EMAIL_NOT_CONFIGURED",
        "La clave de Resend es obligatoria para inicializar el adaptador",
      );
    }
    this.apiKeyForScrubbing = trimmedKey;
    this.emailsClient = options.client ?? new Resend(trimmedKey).emails;
  }

  async send(message: TransactionalEmailMessage): Promise<EmailTransportResult> {
    const payload: CreateEmailOptions = {
      from: message.from,
      to: [...message.to],
      subject: message.subject,
      html: message.html,
      text: message.text,
      headers: {
        "Auto-Submitted": "auto-generated",
        "X-Domigoo-Category": "transactional",
      },
      tags: [
        { name: "category", value: "transactional" },
        { name: "template", value: message.template.toLowerCase() },
      ],
    };

    const requestOptions: CreateEmailRequestOptions | undefined =
      message.idempotencyKey !== undefined ? { idempotencyKey: message.idempotencyKey } : undefined;

    try {
      const response = await this.emailsClient.send(payload, requestOptions);
      if (response.error !== null) {
        const providerReason = response.error.message || "Error del proveedor de correo";
        throw new TransactionalEmailError(
          "EMAIL_PROVIDER_ERROR",
          `Resend rechazó el envío: ${providerReason}`,
          [this.apiKeyForScrubbing],
        );
      }
      const messageId = response.data?.id;
      if (typeof messageId !== "string" || messageId.trim() === "") {
        throw new TransactionalEmailError(
          "EMAIL_PROVIDER_ERROR",
          "Resend no devolvió un identificador de mensaje",
          [this.apiKeyForScrubbing],
        );
      }
      return {
        status: "sent",
        provider: "resend",
        messageId,
      };
    } catch (error) {
      if (error instanceof TransactionalEmailError) {
        throw error;
      }
      const rawMessage =
        error instanceof Error ? error.message : "Error de red al comunicarse con Resend";
      throw new TransactionalEmailError(
        "EMAIL_PROVIDER_ERROR",
        `Fallo al enviar correo mediante Resend: ${rawMessage}`,
        [this.apiKeyForScrubbing],
      );
    }
  }
}

export function createEmailSenderFromEnv(env: NodeJS.ProcessEnv = process.env): EmailSenderPort {
  const config = readTransactionalEmailConfig(env);
  if (!config.ready) {
    return new DisabledEmailSender(config.reason);
  }
  // Red de seguridad adicional: jamás crear cliente real contra Resend en pruebas automatizadas.
  if (env["NODE_ENV"] === "test") {
    return new DisabledEmailSender("disabled");
  }
  return new ResendEmailSender({ apiKey: config.apiKey });
}
