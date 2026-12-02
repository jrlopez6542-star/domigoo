import { validateSenderAddress } from "./email.validation.js";

export type MissingEmailConfigVar = "RESEND_API_KEY" | "RESEND_FROM_EMAIL";

export type TransactionalEmailConfig =
  | {
      readonly enabled: false;
      readonly ready: false;
      readonly reason: "disabled";
      readonly missing: readonly MissingEmailConfigVar[];
    }
  | {
      readonly enabled: true;
      readonly ready: false;
      readonly reason: "missing_config";
      readonly missing: readonly MissingEmailConfigVar[];
    }
  | {
      readonly enabled: true;
      readonly ready: true;
      readonly apiKey: string;
      readonly fromEmail: string;
    };

export function readTransactionalEmailConfig(
  env: NodeJS.ProcessEnv = process.env,
): TransactionalEmailConfig {
  const rawEnabled = env["RESEND_ENABLED"]?.trim().toLowerCase() ?? "";
  const enabled = rawEnabled === "true";
  if (!enabled) {
    return {
      enabled: false,
      ready: false,
      reason: "disabled",
      missing: [],
    };
  }

  const rawApiKey = env["RESEND_API_KEY"]?.trim() ?? "";
  const rawFromEmail = env["RESEND_FROM_EMAIL"]?.trim() ?? "";

  const missing: MissingEmailConfigVar[] = [];
  const validApiKey = rawApiKey !== "" && !/[\r\n\0\s]/.test(rawApiKey) ? rawApiKey : null;
  if (validApiKey === null) {
    missing.push("RESEND_API_KEY");
  }

  const validFromEmail = rawFromEmail !== "" ? validateSenderAddress(rawFromEmail) : null;
  if (validFromEmail === null) {
    missing.push("RESEND_FROM_EMAIL");
  }

  if (validApiKey === null || validFromEmail === null) {
    return {
      enabled: true,
      ready: false,
      reason: "missing_config",
      missing,
    };
  }

  return {
    enabled: true,
    ready: true,
    apiKey: validApiKey,
    fromEmail: validFromEmail,
  };
}
