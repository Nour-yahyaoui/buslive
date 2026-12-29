import { Logger } from '@nestjs/common';

import type { EmailMessage, EmailSender } from './email-sender';

/**
 * Développement sans compte Brevo : l'email est écrit dans la console de l'API
 * (le lien de confirmation peut être ouvert à la main). En production, seul
 * l'objet est écrit : jamais le destinataire ni le lien (données personnelles,
 * jeton secret).
 */
export class LogEmailSender implements EmailSender {
  readonly delivers = false;
  private readonly logger = new Logger('Email');

  constructor(private readonly showContent: boolean) {}

  send(message: EmailMessage): Promise<void> {
    this.logger.log(
      this.showContent
        ? `Email à ${message.to} — ${message.subject}\n${message.text}`
        : `Email non envoyé (EMAIL_PROVIDER=log) — ${message.subject}`,
    );
    return Promise.resolve();
  }
}
