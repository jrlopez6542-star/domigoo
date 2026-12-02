import { TransactionalEmailError } from "./email.errors.js";

export type TransactionalEmailMessage = {
  readonly from: string;
  readonly to: readonly string[];
  readonly subject: string;
  readonly html: string;
  readonly text: string;
  readonly template: string;
  readonly idempotencyKey?: string;
};

export type EmailTransportResult =
  | {
      readonly status: "sent";
      readonly provider: "recording" | "resend";
      readonly messageId: string;
    }
  | {
      readonly status: "skipped";
      readonly provider: "disabled";
      readonly reason: "disabled" | "missing_config";
    };

export interface EmailSenderPort {
  readonly provider: "disabled" | "recording" | "resend";
  send(message: TransactionalEmailMessage): Promise<EmailTransportResult>;
}

export const EMAIL_SENDER = Symbol("EMAIL_SENDER");

export class DisabledEmailSender implements EmailSenderPort {
  readonly provider = "disabled" as const;

  constructor(readonly reason: "disabled" | "missing_config" = "disabled") {}

  send(): Promise<EmailTransportResult> {
    return Promise.resolve({
      status: "skipped",
      provider: "disabled",
      reason: this.reason,
    });
  }
}

export class RecordingEmailSender implements EmailSenderPort {
  readonly provider = "recording" as const;
  readonly sent: TransactionalEmailMessage[] = [];
  private nextFailureCount = 0;
  private sequence = 0;

  failNext(times: number): void {
    this.nextFailureCount = times;
  }

  clear(): void {
    this.sent.length = 0;
    this.nextFailureCount = 0;
    this.sequence = 0;
  }

  send(message: TransactionalEmailMessage): Promise<EmailTransportResult> {
    if (this.nextFailureCount > 0) {
      this.nextFailureCount -= 1;
      return Promise.reject(
        new TransactionalEmailError(
          "EMAIL_PROVIDER_ERROR",
          "Fallo simulado en envío de correo transaccional",
        ),
      );
    }
    this.sequence += 1;
    this.sent.push(message);
    return Promise.resolve({
      status: "sent",
      provider: "recording",
      messageId: `rec_${String(this.sequence)}`,
    });
  }
}
