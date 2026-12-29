// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { unverifiedAccountCutoffs } from '@buslive/shared';
import { jest } from '@jest/globals';

import { UnverifiedAccountsService } from './unverified-accounts.service';

const now = new Date('2026-12-28T10:00:00.000Z');

type FindManyArgs = { where: Record<string, unknown> };

describe('UnverifiedAccountsService.run', () => {
  const reminderTarget = {
    id: 'u-rappel',
    email: 'a@example.tn',
    displayName: 'A',
    locale: 'fr' as const,
  };
  const prisma = {
    user: {
      findMany: jest.fn(async (_args: FindManyArgs): Promise<object[]> => []),
      update: jest.fn(async () => undefined),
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
  let service: UnverifiedAccountsService;

  beforeEach(() => {
    jest.clearAllMocks();
    verification.delivers = true;
    deletionEnabled = true;
    // 1er appel : comptes à relancer ; 2e : comptes à supprimer.
    prisma.user.findMany
      .mockResolvedValueOnce([reminderTarget])
      .mockResolvedValueOnce([{ id: 'u-ancien' }]);
    service = new UnverifiedAccountsService(
      prisma as never,
      verification as never,
      accounts as never,
      config as never,
    );
  });

  /** Service créé avec la suppression automatique désactivée (valeur par défaut). */
  const withoutDeletion = () => {
    deletionEnabled = false;
    return new UnverifiedAccountsService(
      prisma as never,
      verification as never,
      accounts as never,
      config as never,
    );
  };

  it('suppression activée : relance à 3 jours, supprime à 30 jours (rappel parti depuis 27 jours)', async () => {
    const result = await service.run(now);

    const cutoffs = unverifiedAccountCutoffs(now);
    const [remindQuery, deleteQuery] = prisma.user.findMany.mock.calls.map(([args]) => args.where);
    expect(remindQuery).toMatchObject({
      emailVerifiedAt: null,
      verificationReminderSentAt: null,
      createdAt: { lt: cutoffs.remindCreatedBefore },
    });
    // Jamais un modérateur ou un administrateur ; jamais sans rappel parti depuis 27 jours.
    expect(deleteQuery).toMatchObject({
      emailVerifiedAt: null,
      role: 'USER',
      createdAt: { lt: cutoffs.deleteCreatedBefore },
      verificationReminderSentAt: { lt: cutoffs.deleteRemindedBefore },
    });

    expect(verification.send).toHaveBeenCalledWith(reminderTarget, 'REMINDER', now);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u-rappel' },
      data: { verificationReminderSentAt: now },
    });
    expect(accounts.eraseUnverified).toHaveBeenCalledWith('u-ancien', now);
    expect(result).toEqual({ reminded: 1, deleted: 1, skipped: false });
  });

  it('un rappel qui n’est pas parti n’est pas noté comme envoyé (réessayé le lendemain)', async () => {
    verification.send.mockRejectedValueOnce(new Error('Brevo indisponible'));
    const result = await service.run(now);
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(result.reminded).toBe(0);
  });

  it('un compte confirmé entre-temps n’est pas compté comme supprimé', async () => {
    accounts.eraseUnverified.mockResolvedValueOnce(false);
    expect((await service.run(now)).deleted).toBe(0);
  });

  it('suppression désactivée (par défaut) : le rappel part, aucun compte n’est supprimé', async () => {
    const result = await withoutDeletion().run(now);

    expect(verification.send).toHaveBeenCalledWith(reminderTarget, 'REMINDER', now);
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u-rappel' },
      data: { verificationReminderSentAt: now },
    });
    // Seule la recherche des comptes à relancer : aucun compte à supprimer n'est cherché.
    expect(prisma.user.findMany).toHaveBeenCalledTimes(1);
    expect(accounts.eraseUnverified).not.toHaveBeenCalled();
    expect(result).toEqual({ reminded: 1, deleted: 0, skipped: false });
  });

  it('emails désactivés (EMAIL_PROVIDER=log) : ni rappel ni suppression', async () => {
    verification.delivers = false;
    const result = await service.run(now);
    expect(result).toEqual({ reminded: 0, deleted: 0, skipped: true });
    expect(prisma.user.findMany).not.toHaveBeenCalled();
    expect(accounts.eraseUnverified).not.toHaveBeenCalled();
  });
});
