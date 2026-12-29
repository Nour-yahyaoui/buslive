/** Email déjà rédigé dans la langue du destinataire. */
export interface EmailMessage {
  to: string;
  subject: string;
  /** Version texte (lue par les messageries qui n'affichent pas le HTML). */
  text: string;
  html: string;
}

/**
 * Envoi des emails. Trois versions, choisies par EMAIL_PROVIDER : Brevo (réel),
 * console (développement) et mémoire (tests).
 */
export interface EmailSender {
  /**
   * L'email part-il vraiment ? false en mode console : sans email reçu, un
   * compte ne peut pas être confirmé, donc on ne le relance ni ne le supprime.
   */
  readonly delivers: boolean;
  /** Lève une erreur si l'email n'a pas pu partir. */
  send(message: EmailMessage): Promise<void>;
}

/** Jeton d'injection NestJS (une interface n'existe pas à l'exécution). */
export const EMAIL_SENDER = Symbol('EMAIL_SENDER');
