// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { unverifiedAccountCutoffs } from '@buslive/shared';
import { jest } from '@jest/globals';

import { UnverifiedAccountsService } from './unverified-accounts.service';

const now = new Date('2026-12-28T10:00:00.000Z');
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(now.getTime() - days * DAY);

type Where = Record<string, unknown>;

describe('UnverifiedAccountsService.run', () => {
  const account = (id: string, overrides: object = {}) => ({
    id,
    email: `${id}@example.tn`,
    displayName: id,
    locale: 'fr' as const,
    role: 'USER' as const,
    createdAt: ago(4),
    verificationReminderSentAt: null,
    deletionNoticeSentAt: null,
    ...overrides,
  });

  /** Réponses de la base, selon la recherche : à relancer, à prévenir, à supprimer. */
  let toRemind: object[];
  let toNotify: object[];
  let toDelete: object[];
  const prisma = {
    user: {
      findMany: jest.fn(async ({ where }: { where: Where }): Promise<object[]> => {
        if (where.deletionNoticeSentAt === null) return toNotify;
        if (where.verificationReminderSentAt === null) return toRemind;
        return toDelete;
      }),
      update: jest.fn(async () => undefined),
      updateMany: jest.fn(async () => ({ count: 0 })),
    },
  };
  const verification = {
    delivers: true,
    send: jest.fn(async () => undefined),
  };
  const accounts = { eraseUnverified: jest.fn(async () => true) };
  /** DELETE_UNVERIFIED_ACCOUNTS (seule variable lue par le service). */
  let deletionEnabled = true;
  const config = {
    get: jest.fn((key: string) =>
      key === 'DELETE_UNVERIFIED_ACCOUNTS' ? deletionEnabled : undefined,
    ),
  };

  /** Service créé avec la suppression automatique activée ou non. */
  const service = (deletion: boolean) => {
    deletionEnabled = deletion;
    return new UnverifiedAccountsService(
      prisma as never,
      verification as never,
      accounts as never,
      config as never,
    );
  };

  /** Critères de la recherche passée à la base qui contient ce critère. */
  const query = (key: string, value: unknown) =>
    prisma.user.findMany.mock.calls
      .map(([args]) => args.where)
      .find((where) => JSON.stringify(where[key]) === JSON.stringify(value));

  beforeEach(() => {
    jest.clearAllMocks();
    verification.delivers = true;
    toRemind = [account('u-rappel')];
    toNotify = [];
    toDelete = [{ id: 'u-ancien' }];
  });

  it('suppression activée : relance à 3 jours, supprime à 30 jours (rappel et annonce partis depuis 27 jours)', async () => {
    const result = await service(true).run(now);

    const cutoffs = unverifiedAccountCutoffs(now);
    expect(query('verificationReminderSentAt', null)).toMatchObject({
      emailVerifiedAt: null,
      createdAt: { lt: cutoffs.remindCreatedBefore },
    });
    // Jamais un modérateur ou un administrateur ; jamais sans rappel NI sans
    // email annonçant la suppression, partis tous deux depuis 27 jours.
    expect(query('createdAt', { lt: cutoffs.deleteCreatedBefore })).toMatchObject({
      emailVerifiedAt: null,
      role: 'USER',
      verificationReminderSentAt: { lt: cutoffs.deleteRemindedBefore },
      deletionNoticeSentAt: { lt: cutoffs.deleteNoticeSentBefore },
    });

    expect(verification.send).toHaveBeenCalledWith(toRemind[0], 'REMINDER', now);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u-rappel' },
      data: { verificationReminderSentAt: now },
    });
    expect(accounts.eraseUnverified).toHaveBeenCalledWith('u-ancien', now);
    expect(result).toEqual({ reminded: 1, notified: 0, deleted: 1, skipped: false });
  });

  it('suppression activée après des mois désactivée : un compte déjà relancé reçoit d’abord l’annonce', async () => {
    // Relancé il y a six mois, quand le rappel ne parlait pas de suppression.
    const old = account('u-relance-sans-annonce', {
      createdAt: ago(200),
      verificationReminderSentAt: ago(197),
    });
    toRemind = [];
    toNotify = [old];
    // La base ne le renvoie pas : aucune annonce n'est partie depuis 27 jours.
    toDelete = [];

    const result = await service(true).run(now);

    expect(query('deletionNoticeSentAt', null)).toMatchObject({
      emailVerifiedAt: null,
      role: 'USER',
      verificationReminderSentAt: { not: null },
    });
    expect(verification.send).toHaveBeenCalledWith(old, 'DELETION_NOTICE', now);
    expect(accounts.eraseUnverified).not.toHaveBeenCalled();
    expect(result).toEqual({ reminded: 0, notified: 1, deleted: 0, skipped: false });
  });

  it('une annonce qui n’est pas partie n’est pas comptée (réessayée le lendemain)', async () => {
    toRemind = [];
    toNotify = [account('u-relance-sans-annonce', { verificationReminderSentAt: ago(100) })];
    verification.send.mockRejectedValueOnce(new Error('Brevo indisponible'));
    expect((await service(true).run(now)).notified).toBe(0);
  });

  it('suppression désactivée (par défaut) : le rappel part, rien n’est supprimé, les annonces passées sont retirées', async () => {
    const result = await service(false).run(now);

    expect(verification.send).toHaveBeenCalledWith(toRemind[0], 'REMINDER', now);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u-rappel' },
      data: { verificationReminderSentAt: now },
    });
    // Seule la recherche des comptes à relancer : ni annonce, ni suppression.
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(accounts.eraseUnverified).not.toHaveBeenCalled();
    // Si la suppression est réactivée plus tard, chaque compte sera prévenu à nouveau.
    expect(prisma.user.updateMany).toHaveBeenCalledWith({
      where: { emailVerifiedAt: null, deletionNoticeSentAt: { not: null } },
      data: { deletionNoticeSentAt: null },
    });
    expect(result).toEqual({ reminded: 1, notified: 0, deleted: 0, skipped: false });
  });

  it('un rappel qui n’est pas parti n’est pas noté comme envoyé (réessayé le lendemain)', async () => {
    verification.send.mockRejectedValueOnce(new Error('Brevo indisponible'));
    const result = await service(true).run(now);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(result.reminded).toBe(0);
  });

  it('un compte confirmé entre-temps n’est pas compté comme supprimé', async () => {
    accounts.eraseUnverified.mockResolvedValueOnce(false);
    expect((await service(true).run(now)).deleted).toBe(0);
  });

  it('emails désactivés (EMAIL_PROVIDER=log) : ni rappel, ni annonce, ni suppression', async () => {
    verification.delivers = false;
    const result = await service(true).run(now);
    expect(result).toEqual({ reminded: 0, notified: 0, deleted: 0, skipped: true });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(accounts.eraseUnverified).not.toHaveBeenCalled();
  });
});
