// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { TRUST_RULES } from '@buslive/shared';
import { jest } from '@jest/globals';

import { Prisma } from '../generated/prisma/client';
import { ReportEvents } from './reports.events';
import { type Observation, ReportsService } from './reports.service';

const observedAt = new Date('2026-12-15T07:30:00Z');

/** « Pas venu » d'un expert (poids 3), sans horaire précis, envoyé 5 min avant le passage. */
const report = {
  id: '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b',
  userId: 'auteur',
  type: 'NOT_CAME',
  status: 'ACTIVE',
  lineId: 'line-10',
  directionId: 'outbound',
  stopId: 'rejiche',
  serviceDate: null,
  scheduledMinutes: null,
  confirmWeight: 3,
  denyWeight: 0,
  confirmCount: 0,
  denyCount: 0,
  hidden: true, // pas de diffusion Socket.io dans ces tests
  createdAt: new Date(observedAt.getTime() - 5 * 60 * 1000),
  expiresAt: new Date(observedAt.getTime() + 60 * 60 * 1000),
};

const observation: Observation = {
  lineId: report.lineId,
  directionId: report.directionId,
  stopId: report.stopId,
  observedAt,
};

type Vote = { reportId: string; source: 'USER' | 'LIVE'; value: string; weight: number };

/**
 * Base simulée : votes en mémoire et verrou de ligne (SELECT … FOR UPDATE)
 * imité : une transaction qui demande le verrou attend la fin de celle qui le
 * détient, comme PostgreSQL.
 */
function fakeDatabase() {
  const votes: Vote[] = [];
  let lockQueue: Promise<void> = Promise.resolve();
  /** Simule la contrainte unique : un second vote LIVE sur le même signalement → P2002. */
  let uniqueLiveIndex = false;

  const reportVote = {
    findFirst: jest.fn(
      async ({ where }: { where: { reportId: string; source: string } }) =>
        votes.find((v) => v.reportId === where.reportId && v.source === where.source) ?? null,
    ),
    create: jest.fn(async ({ data }: { data: Vote }) => {
      if (
        uniqueLiveIndex &&
        data.source === 'LIVE' &&
        votes.some((v) => v.reportId === data.reportId && v.source === 'LIVE')
      ) {
        throw new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
          code: 'P2002',
          clientVersion: Prisma.prismaVersion.client,
        });
      }
      votes.push(data);
      return data;
    }),
    // Votes des passagers à récompenser lors d'une décision (aucun ici).
    findMany: jest.fn(async () => [] as Vote[]),
    count: jest.fn(
      async ({ where }: { where: { reportId: string; source: string; value: string } }) =>
        votes.filter(
          (v) =>
            v.reportId === where.reportId && v.source === where.source && v.value === where.value,
        ).length,
    ),
  };

  const transaction = jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
    let release = () => {};
    const tx = {
      $queryRaw: jest.fn(async (strings: TemplateStringsArray) => {
        if (strings.join('?').includes('FOR UPDATE')) {
          const previous = lockQueue;
          lockQueue = new Promise<void>((resolve) => (release = resolve));
          await previous;
        }
        return [{ id: report.id, status: 'ACTIVE' }];
      }),
      reportVote,
      report: {
        update: jest.fn(async () => {
          const live = votes.filter((v) => v.reportId === report.id && v.source === 'LIVE');
          return { ...report, denyWeight: live.reduce((sum, v) => sum + v.weight, 0) };
        }),
        updateMany: jest.fn(async () => ({ count: 1 })),
      },
    };
    try {
      return await fn(tx);
    } finally {
      release(); // fin de transaction : le verrou est rendu
    }
  });

  const prisma = {
    $transaction: transaction,
    reportVote,
    report: {
      findMany: jest.fn(async () => [{ ...report }]),
      findUniqueOrThrow: jest.fn(async () => ({ ...report })),
    },
  };

  return {
    prisma,
    votes,
    enableUniqueIndex: () => {
      uniqueLiveIndex = true;
    },
  };
}

describe('ReportsService — preuves automatiques', () => {
  let db: ReturnType<typeof fakeDatabase>;
  let events: ReportEvents;
  let service: ReportsService;

  beforeEach(() => {
    db = fakeDatabase();
    events = new ReportEvents();
    service = new ReportsService(
      db.prisma as never,
      { award: jest.fn() } as never, // TrustService : aucun point versé ici (pas de décision)
      { emitReport: jest.fn() } as never,
      events,
    );
  });

  const liveVotes = () => db.votes.filter((v) => v.source === 'LIVE');

  it('applique la preuve une fois', async () => {
    await service.applyLiveEvidence(observation);
    expect(liveVotes()).toEqual([
      expect.objectContaining({ value: 'DENY', weight: TRUST_RULES.liveEvidenceWeight }),
    ]);
  });

  it('deux passages traités en même temps ne comptent qu’une preuve', async () => {
    await Promise.all([
      service.applyLiveEvidence(observation),
      service.applyLiveEvidence(observation),
    ]);
    expect(liveVotes()).toHaveLength(1);
  });

  it('une preuve déjà enregistrée n’est pas recomptée', async () => {
    await service.applyLiveEvidence(observation);
    await service.applyLiveEvidence(observation);
    expect(liveVotes()).toHaveLength(1);
    expect(db.prisma.report.findUniqueOrThrow).toHaveBeenCalledTimes(1); // une seule diffusion
  });

  it('un doublon refusé par la base (P2002) est ignoré, sans erreur ni annonce', async () => {
    db.enableUniqueIndex();
    // Un autre processus a déjà enregistré la preuve, sans que la recherche la voie.
    db.votes.push({ reportId: report.id, source: 'LIVE', value: 'DENY', weight: 3 });
    db.prisma.reportVote.findFirst.mockResolvedValue(null);
    const resolved = jest.fn();
    events.on('reportResolved', resolved);

    await expect(service.applyLiveEvidence(observation)).resolves.toBeUndefined();

    expect(liveVotes()).toHaveLength(1);
    expect(resolved).not.toHaveBeenCalled();
    expect(db.prisma.report.findUniqueOrThrow).not.toHaveBeenCalled();
  });
});
