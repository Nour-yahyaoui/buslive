import { Module } from '@nestjs/common';

import { EMAIL_SENDER } from './email-sender';
import { emailSenderProvider } from './email.provider';

/** Envoi des emails (Brevo, console ou mémoire selon EMAIL_PROVIDER). */
@Module({
  providers: [emailSenderProvider],
  exports: [EMAIL_SENDER],
})
export class EmailModule {}
