import type { Provider } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { BrevoEmailSender } from './brevo-email-sender';
import { EMAIL_SENDER, type EmailSender } from './email-sender';
import { LogEmailSender } from './log-email-sender';
import { MemoryEmailSender } from './memory-email-sender';

/** Choisit la version d'EmailSender selon EMAIL_PROVIDER (voir .env.example). */
export const emailSenderProvider: Provider = {
  provide: EMAIL_SENDER,
  inject: [ConfigService],
  useFactory: (config: ConfigService<Env, true>): EmailSender => {
    switch (config.get('EMAIL_PROVIDER', { infer: true })) {
      case 'brevo':
        // Présence garantie par la validation de l'environnement (env.schema.ts).
        return new BrevoEmailSender({
          apiKey: config.get('BREVO_API_KEY', { infer: true }) ?? '',
          from: config.get('EMAIL_FROM', { infer: true }) ?? '',
          fromName: config.get('EMAIL_FROM_NAME', { infer: true }),
        });
      case 'memory':
        return new MemoryEmailSender();
      default:
        return new LogEmailSender(config.get('NODE_ENV', { infer: true }) !== 'production');
    }
  },
};
