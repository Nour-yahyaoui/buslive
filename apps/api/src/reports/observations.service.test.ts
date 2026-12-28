// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';

import { LiveEvents, type StopPassedEvent } from '../live/live.events';
import { ObservationsService } from './observations.service';

const event: StopPassedEvent = {
  sessionId: 'session-1',
  lineId: 'line-10',
  directionId: 'outbound',
  stopId: 'rejiche',
  observedAt: new Date('2026-12-15T07:30:00Z'),
};

type Observation = { directionId: string; stopId: string; observedAt: Date };
type FindArgs = {
  where: { directionId: string; stopId: string; observedAt: { gte: Date; lte: Date } };
};

/**
 * Base simulée : observations en mémoire, et verrou consultatif
 * (pg_advisory_xact_lock) imité : il est gardé jusqu'à la fin de la transaction.
 */
function fakeDatabase() {
  const observations: Observation[] = [];
  const steps: string[] = [];
  const lockKeys: unknown[] = [];
  let lockQueue: Promise<void> = Promise.resolve();

  const stopPassageObservation = {
    findFirst: jest.fn(async ({ where }: FindArgs) => {
      steps.push('find');
      return (
        observations.find(
          (o) =>
            o.directionId === where.directionId &&
            o.stopId === where.stopId &&
            o.observedAt >= where.observedAt.gte &&
            o.observedAt <= where.observedAt.lte,
        ) ?? null
      );
    }),
    create: jest.fn(async ({ data }: { data: Observation }) => {
      steps.push('create');
      observations.push(data);
      return data;
    }),
  };

  const prisma = {
    stopPassageObservation,
    lineStop: {
      // Pas d'horaire à rapprocher : matchSchedule renvoie null.
      findFirst: jest.fn(async () => {
        steps.push('match');
        return null;
      }),
    },
    $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) => {
      steps.push('begin');
      let release = () => {};
      const tx = {
        stopPassageObservation,
        $executeRaw: jest.fn(async (strings: TemplateStringsArray, ...values: unknown[]) => {
          if (strings.join('?').includes('pg_advisory_xact_lock')) {
            lockKeys.push(values[0]);
            const previous = lockQueue;
            lockQueue = new Promise<void>((resolve) => (release = resolve));
            await previous;
            steps.push('lock');
          }
          return 1;
        }),
      };
      try {
        return await fn(tx);
      } finally {
        steps.push('commit');
        release(); // fin de transaction : le verrou est rendu
      }
    }),
  };

  return { prisma, observations, steps, lockKeys };
}

describe('ObservationsService.record', () => {
  let db: ReturnType<typeof fakeDatabase>;
  const reports = { applyLiveEvidence: jest.fn(async () => undefined) };
  let service: ObservationsService;

  beforeEach(() => {
    jest.clearAllMocks();
    db = fakeDatabase();
    service = new ObservationsService(db.prisma as never, new LiveEvents(), reports as never);
  });

  it('deux passagers du même bus en même temps : une observation, une preuve', async () => {
    await Promise.all([service.record(event), service.record(event)]);

    expect(db.observations).toHaveLength(1);
    expect(reports.applyLiveEvidence).toHaveBeenCalledTimes(1);
  });

  it('horaire rapproché AVANT la transaction ; verrou, recherche puis création dedans', async () => {
    await service.record(event);

    expect(db.steps).toEqual(['match', 'begin', 'lock', 'find', 'create', 'commit']);
    // Un verrou par couple sens + arrêt.
    expect(db.lockKeys).toEqual([`${event.directionId}:${event.stopId}`]);
    expect(reports.applyLiveEvidence).toHaveBeenCalledWith(event);
  });

  it('un passage déjà observé (± 5 min) n’est ni recréé ni réutilisé comme preuve', async () => {
    db.observations.push({
      directionId: event.directionId,
      stopId: event.stopId,
      observedAt: new Date(event.observedAt.getTime() - 2 * 60 * 1000),
    });

    await service.record(event);

    expect(db.observations).toHaveLength(1);
    expect(reports.applyLiveEvidence).not.toHaveBeenCalled();
  });
});
