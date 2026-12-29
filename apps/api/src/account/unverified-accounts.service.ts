import { unverifiedAccountCutoffs } from '@buslive/shared';
import { Injectable, Logger, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { EmailVerificationService } from '../email-verification/email-verification.service';
import { PrismaService } from '../prisma/prisma.service';
import { AccountService } from './account.service';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Premier passage peu après le démarrage, puis une fois par jour. */
const FIRST_RUN_MS = 90_000;
/** Comptes traités au plus par passage (le reste passe le lendemain). */
const BATCH = 200;

export interface UnverifiedAccountsReport {
  reminded: number;
  deleted: number;
  /** true : emails désactivés (EMAIL_PROVIDER=log), rien n'a été fait. */
  skipped: boolean;
}

/**
 * Comptes dont l'adresse email n'est pas confirmée (EMAIL_VERIFICATION_RULES) :
 * - après 3 jours : un rappel, une seule fois ;
 * - après 30 jours (et 27 jours après le rappel), SEULEMENT si
 *   DELETE_UNVERIFIED_ACCOUNTS=true (désactivée par défaut) : suppression du
 *   compte, comme une suppression demandée (signalements gardés sans auteur).
 * Les modérateurs et administrateurs ne sont jamais supprimés ici. Sans envoi
 * réel d'emails, personne ne peut confirmer : rien n'est fait.
 */
@Injectable()
export class UnverifiedAccountsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(UnverifiedAccountsService.name);
  private timers: NodeJS.Timeout[] = [];
  /** DELETE_UNVERIFIED_ACCOUNTS : sans elle, seul le rappel part. */
  private readonly deletionEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly verification: EmailVerificationService,
    private readonly accounts: AccountService,
    config: ConfigService<Env, true>,
  ) {
    this.deletionEnabled = config.get('DELETE_UNVERIFIED_ACCOUNTS', { infer: true });
  }

  onModuleInit(): void {
    const run = () =>
      void this.run().catch((error: Error) =>
        this.logger.warn(`Traitement des comptes non confirmés impossible : ${error.message}`),
      );
    this.timers = [setTimeout(run, FIRST_RUN_MS), setInterval(run, DAY_MS)];
    for (const timer of this.timers) timer.unref();
  }

  onModuleDestroy(): void {
    for (const timer of this.timers) clearTimeout(timer);
  }

  async run(now = new Date()): Promise<UnverifiedAccountsReport> {
    if (!this.verification.delivers) {
      this.logger.warn(
        'Emails désactivés (EMAIL_PROVIDER=log) : ni rappel ni suppression des comptes non confirmés.',
      );
      return { reminded: 0, deleted: 0, skipped: true };
    }
    const cutoffs = unverifiedAccountCutoffs(now);

    const toRemind = await this.prisma.user.findMany({
      where: {
        emailVerifiedAt: null,
        verificationReminderSentAt: null,
        createdAt: { lt: cutoffs.remindCreatedBefore },
      },
      select: { id: true, email: true, displayName: true, locale: true },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    let reminded = 0;
    for (const user of toRemind) {
      try {
        await this.verification.send(user, 'REMINDER', now);
        // Noté APRÈS l'envoi : un rappel qui n'est pas parti est retenté le lendemain.
        await this.prisma.user.update({
          where: { id: user.id },
          data: { verificationReminderSentAt: now },
        });
        reminded++;
      } catch (error) {
        this.logger.warn(`Rappel non envoyé (compte ${user.id}) : ${(error as Error).message}`);
      }
    }

    if (!this.deletionEnabled) {
      const report = { reminded, deleted: 0, skipped: false };
      this.logger.log({ message: 'comptes non confirmés (suppression désactivée)', ...report });
      return report;
    }

    const toDelete = await this.prisma.user.findMany({
      where: {
        emailVerifiedAt: null,
        role: 'USER',
        createdAt: { lt: cutoffs.deleteCreatedBefore },
        verificationReminderSentAt: { lt: cutoffs.deleteRemindedBefore },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
      take: BATCH,
    });
    let deleted = 0;
    for (const { id } of toDelete) {
      try {
        if (await this.accounts.eraseUnverified(id, now)) deleted++;
      } catch (error) {
        this.logger.warn(`Suppression impossible (compte ${id}) : ${(error as Error).message}`);
      }
    }

    const report = { reminded, deleted, skipped: false };
    this.logger.log({ message: 'comptes non confirmés', ...report });
    return report;
  }
}
