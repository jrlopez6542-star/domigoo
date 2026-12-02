export type EmailErrorCode =
  | "EMAIL_DISABLED"
  | "EMAIL_NOT_CONFIGURED"
  | "EMAIL_INVALID_RECIPIENT"
  | "EMAIL_INVALID_SENDER"
  | "EMAIL_INVALID_TEMPLATE_INPUT"
  | "EMAIL_RATE_LIMITED"
  | "EMAIL_PROVIDER_ERROR";

const RESEND_KEY_PATTERN = /\bre_[A-Za-z0-9_-]{8,}\b/g;

export function scrubSecrets(text: string, secrets: readonly string[] = []): string {
  let clean = text.replace(RESEND_KEY_PATTERN, "[REDACTADO]");
  for (const secret of secrets) {
    const trimmed = secret.trim();
    if (trimmed !== "") {
      clean = clean.split(trimmed).join("[REDACTADO]");
    }
  }
  return clean.slice(0, 300);
}

export class TransactionalEmailError extends Error {
  readonly code: EmailErrorCode;

  constructor(code: EmailErrorCode, message: string, secrets: readonly string[] = []) {
    super(scrubSecrets(message, secrets));
    this.name = "TransactionalEmailError";
    this.code = code;
  }
}
