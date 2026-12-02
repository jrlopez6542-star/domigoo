import fs from "node:fs";
import path from "node:path";
import { Logger } from "@nestjs/common";
import type { CreateEmailOptions, CreateEmailRequestOptions } from "resend";
import { readTransactionalEmailConfig } from "./email.config.js";
import { EmailModule } from "./email.module.js";
import { DisabledEmailSender, RecordingEmailSender } from "./email-sender.port.js";
import { renderTransactionalEmailTemplate } from "./email-templates.js";
import {
  createEmailSenderFromEnv,
  ResendEmailSender,
  type ResendEmailsClient,
} from "./resend-email.adapter.js";
import { TransactionalEmailService } from "./transactional-email.service.js";

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const result: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      result.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      result.push(full);
    }
  }
  return result;
}

describe("ORDEN 038 — Módulo centralizado de correo transaccional con Resend (desactivado por defecto)", () => {
  it("configuración ausente y RESEND_ENABLED=false por defecto impiden cualquier envío real", async () => {
    expect(readTransactionalEmailConfig({})).toEqual({
      enabled: false,
      ready: false,
      reason: "disabled",
      missing: [],
    });

    expect(
      readTransactionalEmailConfig({
        RESEND_ENABLED: "false",
        RESEND_API_KEY: "re_ficticia_1234567890",
        RESEND_FROM_EMAIL: "notificaciones@example.invalid",
      }),
    ).toEqual({
      enabled: false,
      ready: false,
      reason: "disabled",
      missing: [],
    });

    expect(readTransactionalEmailConfig({ RESEND_ENABLED: "true" })).toEqual({
      enabled: true,
      ready: false,
      reason: "missing_config",
      missing: ["RESEND_API_KEY", "RESEND_FROM_EMAIL"],
    });

    expect(
      readTransactionalEmailConfig({
        RESEND_ENABLED: "true",
        RESEND_API_KEY: "re_ficticia_1234567890",
        RESEND_FROM_EMAIL: "remitente-invalido",
      }),
    ).toEqual({
      enabled: true,
      ready: false,
      reason: "missing_config",
      missing: ["RESEND_FROM_EMAIL"],
    });

    const defaultSender = createEmailSenderFromEnv({});
    expect(defaultSender).toBeInstanceOf(DisabledEmailSender);
    expect(defaultSender.provider).toBe("disabled");

    // En NODE_ENV=test jamás crea un adaptador de red real aunque las variables existan
    const testEnvSender = createEmailSenderFromEnv({
      NODE_ENV: "test",
      RESEND_ENABLED: "true",
      RESEND_API_KEY: "re_ficticia_1234567890",
      RESEND_FROM_EMAIL: "notificaciones@example.invalid",
    });
    expect(testEnvSender).toBeInstanceOf(DisabledEmailSender);

    const mockRecorder = new RecordingEmailSender();
    const disabledService = new TransactionalEmailService(
      mockRecorder,
      { appName: "DOMIGOO" },
      {
        configProvider: () => readTransactionalEmailConfig({}),
      },
    );
    const skippedDisabled = await disabledService.send({
      to: "usuario@example.invalid",
      content: {
        template: "SECURITY_ALERT",
        title: "Inicio de sesión",
        summary: "Actividad de prueba",
        occurredAtBogota: "2026-12-01 10:00 COT",
      },
    });
    expect(skippedDisabled).toEqual({
      status: "skipped",
      reason: "disabled",
      template: "SECURITY_ALERT",
    });
    expect(mockRecorder.sent).toHaveLength(0);

    const missingConfigService = new TransactionalEmailService(
      mockRecorder,
      { appName: "DOMIGOO" },
      {
        configProvider: () => readTransactionalEmailConfig({ RESEND_ENABLED: "true" }),
      },
    );
    const skippedMissing = await missingConfigService.send({
      to: "usuario@example.invalid",
      content: {
        template: "OPERATIONAL_ALERT",
        title: "Aviso operativo",
        referenceCode: "DG-038",
        summary: "Detalle de prueba",
      },
    });
    expect(skippedMissing).toEqual({
      status: "skipped",
      reason: "missing_config",
      template: "OPERATIONAL_ALERT",
    });
    expect(mockRecorder.sent).toHaveLength(0);
  });

  it("envía exitosamente mediante mock de Resend con identidad DOMIGOO, cabeceras transaccionales e idempotencyKey", async () => {
    const captured: Array<{
      payload: CreateEmailOptions;
      options: CreateEmailRequestOptions | undefined;
    }> = [];
    const mockClient: ResendEmailsClient = {
      send: (payload, options) => {
        captured.push({ payload, options });
        return Promise.resolve({ data: { id: "re_msg_mock_001" }, error: null });
      },
    };
    const adapter = new ResendEmailSender({
      apiKey: "re_mock_key_no_real_123456",
      client: mockClient,
    });
    const service = new TransactionalEmailService(
      adapter,
      { appName: "DOMIGOO" },
      {
        configProvider: () => ({
          enabled: true,
          ready: true,
          apiKey: "re_mock_key_no_real_123456",
          fromEmail: "DOMIGOO <notificaciones@example.invalid>",
        }),
      },
    );

    const res = await service.send({
      to: ["Cliente.Prueba@Example.Invalid", "cliente.prueba@example.invalid"],
      idempotencyKey: "sec-alert-user-038-1",
      content: {
        template: "SECURITY_ALERT",
        title: "Cambio de seguridad <confirmado>",
        summary: "Se registró un evento de prueba en tu cuenta.",
        occurredAtBogota: "2026-12-01 14:30 COT",
        guidance: "No compartas códigos ni enlaces con nadie.",
      },
    });

    expect(res).toEqual({
      status: "sent",
      provider: "resend",
      messageId: "re_msg_mock_001",
      template: "SECURITY_ALERT",
    });
    expect(captured).toHaveLength(1);
    expect(captured[0]?.payload.from).toBe("DOMIGOO <notificaciones@example.invalid>");
    expect(captured[0]?.payload.to).toEqual(["cliente.prueba@example.invalid"]);
    expect(captured[0]?.payload.subject).toContain("[DOMIGOO] Seguridad:");
    expect(captured[0]?.payload.html).toContain("#29243E");
    expect(captured[0]?.payload.html).toContain("#79D5D0");
    expect(captured[0]?.payload.html).toContain("&lt;confirmado&gt;");
    expect(captured[0]?.payload.html).not.toContain("<confirmado>");
    expect(captured[0]?.payload.html).toContain("Tocancipá");
    expect(captured[0]?.payload.text).toContain("DOMIGOO — Aviso de seguridad");
    expect(captured[0]?.payload.headers).toEqual({
      "Auto-Submitted": "auto-generated",
      "X-Domigoo-Category": "transactional",
    });
    expect(captured[0]?.payload.tags).toEqual([
      { name: "category", value: "transactional" },
      { name: "template", value: "security_alert" },
    ]);
    expect(captured[0]?.options).toEqual({ idempotencyKey: "sec-alert-user-038-1" });
  });

  it("maneja errores del proveedor de forma segura y redacta la API key en respuestas y logs", async () => {
    const fakeSecret = "re_test_secret_NEVER_EXPOSE_987654321";
    const warnMessages: string[] = [];
    const logMessages: string[] = [];
    Logger.overrideLogger({
      log: (msg: unknown) => {
        logMessages.push(String(msg));
      },
      warn: (msg: unknown) => {
        warnMessages.push(String(msg));
      },
      error: (msg: unknown) => {
        warnMessages.push(String(msg));
      },
      debug: () => undefined,
      verbose: () => undefined,
    });

    try {
      const errorClient: ResendEmailsClient = {
        send: () =>
          Promise.resolve({
            data: null,
            error: {
              message: `Authentication failed for token ${fakeSecret}`,
              statusCode: 401,
            },
          }),
      };
      const adapter = new ResendEmailSender({ apiKey: fakeSecret, client: errorClient });
      const service = new TransactionalEmailService(
        adapter,
        { appName: "DOMIGOO" },
        {
          configProvider: () => ({
            enabled: true,
            ready: true,
            apiKey: fakeSecret,
            fromEmail: "notificaciones@example.invalid",
          }),
        },
      );

      const failedProvider = await service.send({
        to: "titular.privado@example.invalid",
        content: {
          template: "ACCOUNT_ACTION_LINK",
          title: "Acción de cuenta",
          summary: "Usa el enlace temporal para continuar.",
          actionLabel: "Continuar",
          actionUrl: "https://app.example.invalid/accion?token=tok_no_loguear_123",
          expiresInMinutes: 15,
        },
      });

      expect(failedProvider.status).toBe("failed");
      if (failedProvider.status === "failed") {
        expect(failedProvider.errorCode).toBe("EMAIL_PROVIDER_ERROR");
        expect(failedProvider.message).not.toContain(fakeSecret);
        expect(failedProvider.message).toContain("[REDACTADO]");
      }

      // Error de red lanzado como excepción
      const throwingClient: ResendEmailsClient = {
        send: () => Promise.reject(new Error(`Network error with ${fakeSecret}`)),
      };
      const throwingService = new TransactionalEmailService(
        new ResendEmailSender({ apiKey: fakeSecret, client: throwingClient }),
        { appName: "DOMIGOO" },
        {
          configProvider: () => ({
            enabled: true,
            ready: true,
            apiKey: fakeSecret,
            fromEmail: "notificaciones@example.invalid",
          }),
        },
      );
      const failedNetwork = await throwingService.send({
        to: "titular.privado@example.invalid",
        content: {
          template: "OPERATIONAL_ALERT",
          title: "Incidencia",
          referenceCode: "DG-999",
          summary: "Resumen operativo",
        },
      });
      expect(failedNetwork.status).toBe("failed");
      if (failedNetwork.status === "failed") {
        expect(failedNetwork.errorCode).toBe("EMAIL_PROVIDER_ERROR");
        expect(failedNetwork.message).not.toContain(fakeSecret);
      }

      const allLogs = [...warnMessages, ...logMessages].join("\n");
      expect(allLogs).not.toContain(fakeSecret);
      expect(allLogs).not.toContain("tok_no_loguear_123");
      expect(allLogs).not.toContain("titular.privado@example.invalid");
      expect(allLogs).toContain("ti***@example.invalid");
    } finally {
      Logger.overrideLogger(true);
    }
  });

  it("valida destinatarios, rechaza inyección de cabeceras, bloquea envíos masivos y valida enlaces HTTPS", async () => {
    const recorder = new RecordingEmailSender();
    const service = new TransactionalEmailService(
      recorder,
      { appName: "DOMIGOO" },
      {
        configProvider: () => ({
          enabled: true,
          ready: true,
          apiKey: "re_mock_key_validation_1234",
          fromEmail: "notificaciones@example.invalid",
        }),
      },
    );

    const baseContent = {
      template: "OPERATIONAL_ALERT" as const,
      title: "Aviso",
      referenceCode: "DG-VAL",
      summary: "Resumen",
    };

    const invalidCases: Array<string | string[]> = [
      "",
      "no-es-un-correo",
      "victima@example.invalid\r\nBcc:atacante@example.invalid",
      [
        "u1@example.invalid",
        "u2@example.invalid",
        "u3@example.invalid",
        "u4@example.invalid",
        "u5@example.invalid",
        "u6@example.invalid",
      ],
    ];

    for (const badTo of invalidCases) {
      const res = await service.send({ to: badTo, content: baseContent });
      expect(res.status).toBe("failed");
      if (res.status === "failed") {
        expect(res.errorCode).toBe("EMAIL_INVALID_RECIPIENT");
      }
    }

    const badLinkRes = await service.send({
      to: "ok@example.invalid",
      content: {
        template: "ACCOUNT_ACTION_LINK",
        title: "Acción",
        summary: "Resumen",
        actionLabel: "Abrir",
        actionUrl: "javascript:alert(1)",
        expiresInMinutes: 15,
      },
    });
    expect(badLinkRes.status).toBe("failed");
    if (badLinkRes.status === "failed") {
      expect(badLinkRes.errorCode).toBe("EMAIL_INVALID_TEMPLATE_INPUT");
    }

    const insecureHttpLink = await service.send({
      to: "ok@example.invalid",
      content: {
        template: "ACCOUNT_ACTION_LINK",
        title: "Acción",
        summary: "Resumen",
        actionLabel: "Abrir",
        actionUrl: "http://example.invalid/no-https",
        expiresInMinutes: 15,
      },
    });
    expect(insecureHttpLink.status).toBe("failed");
    if (insecureHttpLink.status === "failed") {
      expect(insecureHttpLink.errorCode).toBe("EMAIL_INVALID_TEMPLATE_INPUT");
    }

    expect(recorder.sent).toHaveLength(0);
  });

  it("evita envíos duplicados con idempotencyKey y aplica límite de tasa por destinatario", async () => {
    let clockMs = 1_700_000_000_000;
    const recorder = new RecordingEmailSender();
    const service = new TransactionalEmailService(
      recorder,
      { appName: "DOMIGOO" },
      {
        configProvider: () => ({
          enabled: true,
          ready: true,
          apiKey: "re_mock_key_dedup_123456",
          fromEmail: "notificaciones@example.invalid",
        }),
        now: () => clockMs,
        dedupTtlMs: 60_000,
        rateLimitWindowMs: 60_000,
        rateLimitMaxPerRecipient: 2,
      },
    );

    const payload = {
      to: "reintento@example.invalid",
      idempotencyKey: "order-alert-038-retry",
      content: {
        template: "OPERATIONAL_ALERT" as const,
        title: "Aviso operativo",
        referenceCode: "DG-038-R1",
        summary: "Mensaje único ante reintentos.",
      },
    };

    const first = await service.send(payload);
    expect(first).toEqual({
      status: "sent",
      provider: "recording",
      messageId: "rec_1",
      template: "OPERATIONAL_ALERT",
    });

    // Reintento con la misma idempotencyKey -> deduplicado, NO vuelve a enviar
    const second = await service.send(payload);
    expect(second).toEqual({
      status: "deduplicated",
      provider: "recording",
      messageId: "rec_1",
      template: "OPERATIONAL_ALERT",
    });
    expect(recorder.sent).toHaveLength(1);

    // Segundo envío distinto permitido dentro del límite (2 por ventana)
    const third = await service.send({
      ...payload,
      idempotencyKey: "order-alert-038-distinct-2",
    });
    expect(third.status).toBe("sent");
    expect(recorder.sent).toHaveLength(2);

    // Tercer envío distinto dentro de la misma ventana -> bloqueado por rate-limit anti-abuso
    const limited = await service.send({
      ...payload,
      idempotencyKey: "order-alert-038-distinct-3",
    });
    expect(limited.status).toBe("failed");
    if (limited.status === "failed") {
      expect(limited.errorCode).toBe("EMAIL_RATE_LIMITED");
    }
    expect(recorder.sent).toHaveLength(2);

    // Al vencer la ventana de TTL y rate-limit, permite nuevo envío
    clockMs += 61_000;
    const afterWindow = await service.send(payload);
    expect(afterWindow.status).toBe("sent");
    expect(recorder.sent).toHaveLength(3);
  });

  it("EmailModule no expone endpoints HTTP públicos, plantillas no incluyen marketing y las variables no se leen en web/admin/móvil", () => {
    const controllers = Reflect.getMetadata("controllers", EmailModule) as unknown[] | undefined;
    expect(controllers ?? []).toHaveLength(0);

    const renderedLink = renderTransactionalEmailTemplate({
      template: "ACCOUNT_ACTION_LINK",
      title: "Confirmar acción",
      summary: "Confirma esta solicitud.",
      actionLabel: "Confirmar",
      actionUrl: "https://domigoo.example.invalid/verificar?t=abc",
      expiresInMinutes: 30,
    });
    expect(renderedLink.html).toContain("30 minutos");
    expect(renderedLink.text).toContain("30 minutos");
    expect(renderedLink.html).toContain("no publicitario");

    const repoRoot = path.resolve(process.cwd(), "../..");
    for (const envFile of [".env.example", ".env.staging.example"]) {
      const content = fs.readFileSync(path.join(repoRoot, envFile), "utf8");
      expect(content).toContain("RESEND_API_KEY=\n");
      expect(content).toContain("RESEND_FROM_EMAIL=\n");
      expect(content).toContain("RESEND_ENABLED=false");
    }

    for (const clientDir of ["apps/web/src", "apps/admin/src", "apps/movil/src"]) {
      for (const filePath of walkFiles(path.join(repoRoot, clientDir))) {
        const content = fs.readFileSync(filePath, "utf8");
        expect(content).not.toContain("RESEND_API_KEY");
        expect(content).not.toContain("RESEND_FROM_EMAIL");
        expect(content).not.toContain("RESEND_ENABLED");
        expect(content).not.toMatch(/from\s+["']resend["']/);
      }
    }
  });
});
