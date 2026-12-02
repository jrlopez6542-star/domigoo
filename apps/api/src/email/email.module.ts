import { Module } from "@nestjs/common";
import { EMAIL_SENDER } from "./email-sender.port.js";
import { createEmailSenderFromEnv } from "./resend-email.adapter.js";
import { TransactionalEmailService } from "./transactional-email.service.js";

/**
 * Módulo centralizado de correo transaccional (desactivado por defecto).
 * No expone controladores HTTP públicos para impedir envíos arbitrarios.
 */
@Module({
  providers: [
    {
      provide: EMAIL_SENDER,
      useFactory: () => createEmailSenderFromEnv(),
    },
    TransactionalEmailService,
  ],
  exports: [EMAIL_SENDER, TransactionalEmailService],
})
export class EmailModule {}
