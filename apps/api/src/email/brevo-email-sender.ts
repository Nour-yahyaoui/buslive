import type { EmailMessage, EmailSender } from './email-sender';

/** API d'envoi d'emails transactionnels de Brevo. */
const BREVO_URL = 'https://api.brevo.com/v3/smtp/email';
/** Au-delà, on abandonne : l'inscription ne doit pas attendre un fournisseur en panne. */
const TIMEOUT_MS = 5000;

export interface BrevoOptions {
  apiKey: string;
  /** Adresse de l'expéditeur (domaine validé dans Brevo). */
  from: string;
  fromName: string;
}

/**
 * Envoi réel par Brevo (appel HTTP, sans bibliothèque). Le contenu de l'email
 * n'apparaît jamais dans les erreurs : elles finissent dans les journaux.
 */
export class BrevoEmailSender implements EmailSender {
  readonly delivers = true;

  constructor(
    private readonly options: BrevoOptions,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async send(message: EmailMessage): Promise<void> {
    const response = await this.fetchFn(BREVO_URL, {
      method: 'POST',
      headers: {
        'api-key': this.options.apiKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { email: this.options.from, name: this.options.fromName },
        to: [{ email: message.to }],
        subject: message.subject,
        textContent: message.text,
        htmlContent: message.html,
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) {
      throw new Error(`Brevo a refusé l’email (HTTP ${response.status}).`);
    }
  }
}
