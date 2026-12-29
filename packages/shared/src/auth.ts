import { z } from 'zod';

import { LocaleSchema } from './i18n';
import { UserProfileSchema } from './user';

/** Longueurs du mot de passe (recommandations NIST : longueur, pas de complexité imposée). */
export const PASSWORD_MIN_LENGTH = 8;
/** Limite haute : un mot de passe géant ralentirait volontairement le hachage (déni de service). */
export const PASSWORD_MAX_LENGTH = 128;

/**
 * Email nettoyé (espaces retirés, minuscules) PUIS validé.
 * L'ordre compte : « z.email().trim() » validerait avant de nettoyer.
 */
export const EmailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Adresse email invalide.'))
  .meta({ format: 'email', example: 'ines@example.tn' });

export const PasswordSchema = z
  .string()
  .min(
    PASSWORD_MIN_LENGTH,
    `Le mot de passe doit contenir au moins ${PASSWORD_MIN_LENGTH} caractères.`,
  )
  .max(
    PASSWORD_MAX_LENGTH,
    `Le mot de passe ne doit pas dépasser ${PASSWORD_MAX_LENGTH} caractères.`,
  );

export const DISPLAY_NAME_MIN_LENGTH = 2;
export const DISPLAY_NAME_MAX_LENGTH = 50;

/**
 * Caractère de remplacement Unicode (U+FFFD). Il apparaît quand un texte mal
 * encodé (pas en UTF-8) est décodé : on refuse plutôt que d'enregistrer un nom abîmé.
 */
export const REPLACEMENT_CHARACTER = String.fromCharCode(0xfffd);

export const DisplayNameSchema = z
  .string()
  .trim()
  .min(
    DISPLAY_NAME_MIN_LENGTH,
    `Le nom doit contenir au moins ${DISPLAY_NAME_MIN_LENGTH} caractères.`,
  )
  .max(
    DISPLAY_NAME_MAX_LENGTH,
    `Le nom ne doit pas dépasser ${DISPLAY_NAME_MAX_LENGTH} caractères.`,
  )
  .refine(
    (name) => !name.includes(REPLACEMENT_CHARACTER),
    'Le nom contient des caractères invalides.',
  );

/**
 * Corps de POST /auth/register.
 * Les champs inconnus (ex. « role ») sont ignorés : impossible de s'inscrire ADMIN.
 */
export const RegisterSchema = z.object({
  email: EmailSchema,
  password: PasswordSchema,
  displayName: DisplayNameSchema,
  locale: LocaleSchema.default('fr'),
});
export type RegisterInput = z.infer<typeof RegisterSchema>;

/**
 * Corps de POST /auth/login. Pas de longueur minimale ici : les règles peuvent
 * évoluer, un ancien mot de passe valide doit toujours permettre la connexion.
 */
export const LoginSchema = z.object({
  email: EmailSchema,
  password: z.string().min(1).max(PASSWORD_MAX_LENGTH),
});
export type LoginInput = z.infer<typeof LoginSchema>;

// --- Confirmation de l'adresse email ------------------------------------------------

/**
 * Un compte non confirmé garde l'accès à tout, mais ses signalements et ses
 * votes pèsent moitié moins (TRUST_RULES.unverifiedWeightFactor). Sans
 * confirmation, un rappel part après 3 jours. La suppression après 30 jours
 * n'a lieu que si le serveur l'active (DELETE_UNVERIFIED_ACCOUNTS, désactivée
 * par défaut) ; la politique de confidentialité ne l'annonce que dans ce cas.
 * Elle exige aussi un email annonçant la suppression parti depuis 27 jours.
 */
export const EMAIL_VERIFICATION_RULES = {
  /** Validité d'un lien de confirmation (un nouveau lien remplace l'ancien). */
  linkValidityDays: 7,
  /** Rappel par email au compte toujours pas confirmé. */
  reminderAfterDays: 3,
  /** Compte jamais confirmé : supprimé (seulement si DELETE_UNVERIFIED_ACCOUNTS=true). */
  deleteAfterDays: 30,
} as const;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Délai minimal entre un email (rappel, annonce) et la suppression : 27 jours. */
const NOTICE_DAYS =
  EMAIL_VERIFICATION_RULES.deleteAfterDays - EMAIL_VERIFICATION_RULES.reminderAfterDays;

/**
 * Dates limites du traitement quotidien des comptes non confirmés. La
 * suppression exige aussi que le rappel ET un email annonçant la suppression
 * soient partis depuis 27 jours : un compte relancé quand la suppression était
 * désactivée (rappel muet sur la suppression), ou qui n'a jamais reçu d'email
 * (envoi désactivé, panne), n'est pas supprimé sans avoir été prévenu à temps.
 */
export function unverifiedAccountCutoffs(now: Date): {
  remindCreatedBefore: Date;
  deleteCreatedBefore: Date;
  deleteRemindedBefore: Date;
  deleteNoticeSentBefore: Date;
} {
  const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);
  const rules = EMAIL_VERIFICATION_RULES;
  return {
    remindCreatedBefore: ago(rules.reminderAfterDays),
    deleteCreatedBefore: ago(rules.deleteAfterDays),
    deleteRemindedBefore: ago(NOTICE_DAYS),
    deleteNoticeSentBefore: ago(NOTICE_DAYS),
  };
}

/**
 * Date à partir de laquelle un compte non confirmé peut être supprimé (si la
 * suppression est activée), annoncée dans l'email et dans l'app. Un email pas
 * encore parti (rappel, annonce : null) partira au plus tôt maintenant.
 */
export function unverifiedDeletionFrom(
  account: {
    createdAt: Date;
    verificationReminderSentAt: Date | null;
    deletionNoticeSentAt: Date | null;
  },
  now: Date,
): Date {
  const rules = EMAIL_VERIFICATION_RULES;
  const created = account.createdAt.getTime();
  const reminder =
    account.verificationReminderSentAt?.getTime() ??
    Math.max(created + rules.reminderAfterDays * DAY_MS, now.getTime());
  const notice = account.deletionNoticeSentAt?.getTime() ?? now.getTime();
  return new Date(
    Math.max(
      created + rules.deleteAfterDays * DAY_MS,
      reminder + NOTICE_DAYS * DAY_MS,
      notice + NOTICE_DAYS * DAY_MS,
    ),
  );
}

/** Corps de POST /auth/refresh et POST /auth/logout. */
export const RefreshTokenInputSchema = z.object({
  refreshToken: z.string().min(20).max(200),
});
export type RefreshTokenInput = z.infer<typeof RefreshTokenInputSchema>;

export const AuthTokensSchema = z.object({
  /** JWT à envoyer dans l'en-tête « Authorization: Bearer … ». */
  accessToken: z.string(),
  /** Durée de validité de l'access token, en secondes. */
  accessTokenExpiresIn: z.number().int().positive(),
  /** Jeton opaque à conserver de façon sécurisée (expo-secure-store côté mobile). */
  refreshToken: z.string(),
  refreshTokenExpiresAt: z.iso.datetime(),
});
export type AuthTokens = z.infer<typeof AuthTokensSchema>;

/** Réponse de /auth/register, /auth/login et /auth/refresh. */
export const AuthResponseSchema = z.object({
  user: UserProfileSchema,
  tokens: AuthTokensSchema,
});
export type AuthResponse = z.infer<typeof AuthResponseSchema>;
