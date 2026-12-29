import { randomBytes } from 'node:crypto';

import {
  EMAIL_VERIFICATION_RULES,
  type Locale,
  type Role,
  unverifiedDeletionFrom,
} from '@buslive/shared';
import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { hashToken } from '../auth/refresh-token.service';
import type { Env } from '../config/env.schema';
import { EMAIL_SENDER, type EmailSender } from '../email/email-sender';
import { PrismaService } from '../prisma/prisma.service';
import { type VerificationEmailKind, verificationEmail } from './verification-content';

const DAY_MS = 24 * 60 * 60 * 1000;
/** randomBytes(32) en base64url : 43 caractères. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Chemin du lien de confirmation (sous le préfixe de l'API : aucun réglage de Caddy). */
export const VERIFY_EMAIL_PATH = '/api/v1/auth/verify-email';

export interface VerifiableUser {
  id: string;
  email: string;
  displayName: string;
  locale: Locale;
  role: Role;
  createdAt: Date;
  verificationReminderSentAt: Date | null;
  deletionNoticeSentAt: Date | null;
}

/** Champs à lire pour envoyer un email de confirmation (select Prisma). */
export const VERIFIABLE_USER_SELECT = {
  id: true,
  email: true,
  displayName: true,
  locale: true,
  role: true,
  createdAt: true,
  verificationReminderSentAt: true,
  deletionNoticeSentAt: true,
} as const;

export interface VerificationResult {
  outcome: 'VERIFIED' | 'INVALID';
  /** Langue du compte, pour la page affichée (inconnue si le lien l'est). */
  locale?: Locale;
}

/**
 * Confirmation de l'adresse email : un lien à usage unique (jeton aléatoire de
 * 256 bits, seule son empreinte SHA-256 est en base) est envoyé à l'inscription,
 * renvoyé sur demande et au rappel. Un nouveau lien remplace les précédents.
 */
@Injectable()
export class EmailVerificationService {
  private readonly logger = new Logger(EmailVerificationService.name);
  private readonly publicUrl: string;
  /** DELETE_UNVERIFIED_ACCOUNTS : l'email annonce la suppression seulement si elle aura lieu. */
  private readonly deletionEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    @Inject(EMAIL_SENDER) private readonly sender: EmailSender,
    config: ConfigService<Env, true>,
  ) {
    this.publicUrl = config.get('PUBLIC_URL', { infer: true });
    this.deletionEnabled = config.get('DELETE_UNVERIFIED_ACCOUNTS', { infer: true });
  }

  /** Les emails partent-ils vraiment ? (false en mode console, EMAIL_PROVIDER=log) */
  get delivers(): boolean {
    return this.sender.delivers;
  }

  /**
   * Crée un nouveau lien (les anciens ne servent plus) et l'envoie. Lève une
   * erreur si l'envoi échoue. Si la suppression automatique s'applique à ce
   * compte, l'email en donne la date, et la première annonce partie est notée
   * (deletionNoticeSentAt) : la suppression n'a lieu que 27 jours après.
   */
  async send(user: VerifiableUser, kind: VerificationEmailKind, now = new Date()): Promise<void> {
    // Comme UnverifiedAccountsService : jamais un modérateur ni un administrateur,
    // et rien sans envoi réel (EMAIL_PROVIDER=log : personne n'est prévenu).
    const announce = this.deletionEnabled && user.role === 'USER' && this.sender.delivers;
    const deletionFrom = announce
      ? unverifiedDeletionFrom(
          {
            createdAt: user.createdAt,
            // Le rappel part maintenant (noté par la tâche quotidienne juste après).
            verificationReminderSentAt: kind === 'REMINDER' ? now : user.verificationReminderSentAt,
            deletionNoticeSentAt: user.deletionNoticeSentAt,
          },
          now,
        )
      : null;
    const token = randomBytes(32).toString('base64url');
    await this.prisma.$transaction([
      this.prisma.emailVerificationToken.deleteMany({ where: { userId: user.id } }),
      this.prisma.emailVerificationToken.create({
        data: {
          userId: user.id,
          tokenHash: hashToken(token),
          expiresAt: new Date(now.getTime() + EMAIL_VERIFICATION_RULES.linkValidityDays * DAY_MS),
        },
      }),
    ]);
    const link = `${this.publicUrl}${VERIFY_EMAIL_PATH}?token=${token}`;
    await this.sender.send({
      to: user.email,
      ...verificationEmail(user.locale, {
        displayName: user.displayName,
        link,
        kind,
        deletionFrom,
      }),
    });
    if (announce) {
      // Noté APRÈS l'envoi, une seule fois : une annonce plus récente ne
      // repousse pas la date déjà donnée.
      await this.prisma.user.updateMany({
        where: { id: user.id, deletionNoticeSentAt: null },
        data: { deletionNoticeSentAt: now },
      });
    }
  }

  /**
   * Juste après l'inscription : un échec d'envoi (fournisseur en panne) ne fait
   * pas échouer l'inscription. L'app propose de renvoyer l'email.
   */
  async sendWelcome(user: VerifiableUser): Promise<void> {
    try {
      await this.send(user, 'WELCOME');
    } catch (error) {
      // Identifiant technique seulement (jamais l'adresse email).
      this.logger.warn(
        `Email de confirmation non envoyé (compte ${user.id}) : ${(error as Error).message}`,
      );
    }
  }

  /** « Renvoyer l'email » (Profil). */
  async resend(userId: string): Promise<void> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { ...VERIFIABLE_USER_SELECT, emailVerifiedAt: true },
    });
    if (!user) throw new NotFoundException('Compte introuvable.');
    if (user.emailVerifiedAt) throw new ConflictException('Ton adresse email est déjà confirmée.');
    try {
      await this.send(user, 'WELCOME');
    } catch (error) {
      this.logger.warn(
        `Email de confirmation non envoyé (compte ${user.id}) : ${(error as Error).message}`,
      );
      throw new ServiceUnavailableException(
        'Impossible d’envoyer l’email pour le moment. Réessaie plus tard.',
      );
    }
  }

  /**
   * Lien ouvert : confirme l'adresse et efface les liens du compte. Lien
   * inconnu, expiré ou déjà utilisé : INVALID (même réponse dans tous les cas).
   * Deux ouvertures simultanées : la mise à jour conditionnelle ne confirme
   * qu'une fois, et toutes deux affichent « confirmée ».
   */
  async verify(token: string, now = new Date()): Promise<VerificationResult> {
    if (!TOKEN_FORMAT.test(token)) return { outcome: 'INVALID' };
    const row = await this.prisma.emailVerificationToken.findUnique({
      where: { tokenHash: hashToken(token) },
      include: { user: { select: { id: true, locale: true } } },
    });
    if (!row) return { outcome: 'INVALID' };
    if (row.expiresAt <= now) return { outcome: 'INVALID', locale: row.user.locale };

    await this.prisma.$transaction([
      this.prisma.user.updateMany({
        where: { id: row.userId, emailVerifiedAt: null },
        data: { emailVerifiedAt: now },
      }),
      this.prisma.emailVerificationToken.deleteMany({ where: { userId: row.userId } }),
    ]);
    return { outcome: 'VERIFIED', locale: row.user.locale };
  }
}
