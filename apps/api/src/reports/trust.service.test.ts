// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { TRUST_RULES } from '@buslive/shared';
import { jest } from '@jest/globals';

import { LiveEvents } from '../live/live.events';
import { TrustService } from './trust.service';

type CountArgs = { where: { userId: string; reason: string; createdAt: { gte: Date } } };

describe('TrustService.rewardSharing', () => {
  /** Ordre des opérations en base : « lock », « count », « update », « create »… */
  let steps: string[];
  /** Récompenses de partage déjà versées aujourd'hui. */
  let rewardedToday: number;

  const tx = {
    $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
      steps.push(strings.join('?').includes('FOR UPDATE') ? 'lock' : 'query');
      return [{ id: 'ines', trust_score: 0 }];
    }),
    trustEvent: {
      count: jest.fn(async (_args: CountArgs) => {
        steps.push('count');
        return rewardedToday;
      }),
      create: jest.fn(async () => {
        steps.push('create');
      }),
    },
    user: {
      update: jest.fn(async () => {
        steps.push('update');
      }),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (fn: (client: typeof tx) => Promise<unknown>) => {
      steps.push('begin');
      const result = await fn(tx);
      steps.push('commit');
      return result;
    }),
    // Un compte HORS transaction ne verrait pas une récompense en cours ailleurs.
    trustEvent: {
      count: jest.fn(async () => {
        steps.push('count hors transaction');
        return rewardedToday;
      }),
    },
  };
  let service: TrustService;

  beforeEach(() => {
    jest.clearAllMocks();
    steps = [];
    rewardedToday = 0;
    service = new TrustService(prisma as never, new LiveEvents());
  });

  it('verrouille l’utilisateur, PUIS compte les récompenses du jour, dans la même transaction', async () => {
    await service.rewardSharing('ines');

    expect(steps.slice(0, 3)).toEqual(['begin', 'lock', 'count']);
    expect(steps).toContain('create');
    expect(steps.at(-1)).toBe('commit');
    expect(steps).not.toContain('count hors transaction');
  });

  it('ne verse rien au-delà de la limite du jour', async () => {
    rewardedToday = TRUST_RULES.maxRewardedSharingsPerDay;

    await service.rewardSharing('ines');

    expect(steps).toEqual(['begin', 'lock', 'count', 'commit']);
  });

  it('compte à partir de minuit, heure de Tunis', async () => {
    // 23 h 30 UTC = 0 h 30 le lendemain à Tunis (UTC+1) : la journée vient de commencer.
    await service.rewardSharing('ines', new Date('2026-12-15T23:30:00Z'));

    const [args] = tx.trustEvent.count.mock.calls[0]!;
    expect(args.where).toMatchObject({ userId: 'ines', reason: 'SHARING_COMPLETED' });
    expect(args.where.createdAt.gte.toISOString()).toBe('2026-12-15T23:00:00.000Z');
  });
});

describe('TrustService.weightOf', () => {
  const user = { trustScore: 0, emailVerifiedAt: null as Date | null };
  const prisma = { user: { findUnique: jest.fn(async () => user) } };
  const service = new TrustService(prisma as never, new LiveEvents());

  it('adresse email non confirmée : le poids est divisé par deux', async () => {
    user.emailVerifiedAt = null;
    expect(await service.weightOf('u1')).toEqual({
      score: 0,
      weight: TRUST_RULES.unverifiedWeightFactor,
    });
  });

  it('adresse confirmée : poids normal', async () => {
    user.emailVerifiedAt = new Date();
    expect(await service.weightOf('u1')).toEqual({ score: 0, weight: 1 });
  });
});
