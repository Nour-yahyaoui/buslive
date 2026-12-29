import type { EmailMessage, EmailSender } from './email-sender';

/** Tests automatiques : garde les emails en mémoire pour les vérifier. */
export class MemoryEmailSender implements EmailSender {
  readonly delivers = true;
  readonly sent: EmailMessage[] = [];
  /** true : simule une panne du fournisseur (l'envoi lève une erreur). */
  failing = false;

  send(message: EmailMessage): Promise<void> {
    if (this.failing) return Promise.reject(new Error('Envoi simulé en échec.'));
    this.sent.push(message);
    return Promise.resolve();
  }

  clear(): void {
    this.sent.length = 0;
    this.failing = false;
  }
}
