// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';
import { ConflictException } from '@nestjs/common';

import { Prisma } from '../generated/prisma/client';
import { RidesService } from './rides.service';

const NOW = new Date('2026-12-15T08:00:00Z');
const OFFER = 'b1c2d3e4-0000-4000-8000-000000000001';
const DRIVER = 'conducteur';
const PASSENGER = 'passager';

const locality = (code: string) => ({
  id: `loc-${code}`,
  code,
  nameFr: code,
  nameAr: code,
  governorate: { code: 'TN-53' },
});
const person = (id: string) => ({ id, displayName: id, trustScore: 1000, phone: '+21622123456' });

interface RequestRow {
  id: string;
  offerId: string;
  passengerId: string;
  seats: number;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
  createdAt: Date;
  respondedAt: Date | null;
}

type RequestWhere = { id?: string; offerId?: string; status?: string | { in: string[] } };

/**
 * Base simulée EN MÉMOIRE : une annonce et ses demandes. « onLock » s'exécute
 * quand le service verrouille l'annonce (SELECT … FOR UPDATE) : il simule une
 * modification validée par une autre requête juste avant que le verrou soit obtenu.
 */
function fakeRides() {
  const offer = {
    id: OFFER,
    driverId: DRIVER,
    status: 'ACTIVE' as 'ACTIVE' | 'CANCELLED',
    departureAt: new Date(NOW.getTime() + 2 * 60 * 60_000),
    seats: 2,
    priceMillimes: 4000,
    cancelledAt: null as Date | null,
    from: locality('ksour-essef'),
    to: locality('sousse'),
    driver: person(DRIVER),
  };
  const requests: RequestRow[] = [];
  const state = {
    offer,
    requests,
    onLock: undefined as (() => void) | undefined,
    createError: undefined as Error | undefined,
  };

  const matches = (row: RequestRow, where: RequestWhere) =>
    (!where.id || row.id === where.id) &&
    (!where.offerId || row.offerId === where.offerId) &&
    (!where.status ||
      (typeof where.status === 'string'
        ? row.status === where.status
        : where.status.in.includes(row.status)));

  const rideRequest = {
    count: jest.fn(async () => 0),
    create: jest.fn(
      async ({ data }: { data: Pick<RequestRow, 'offerId' | 'passengerId' | 'seats'> }) => {
        if (state.createError) throw state.createError;
        const row: RequestRow = {
          id: `demande-${requests.length + 1}`,
          status: 'PENDING',
          createdAt: NOW,
          respondedAt: null,
          ...data,
        };
        requests.push(row);
        return { ...row };
      },
    ),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: Partial<RequestRow> }) => {
        const row = requests.find((r) => r.id === where.id)!;
        Object.assign(row, data);
        return { ...row };
      },
    ),
    updateMany: jest.fn(
      async ({ where, data }: { where: RequestWhere; data: Partial<RequestRow> }) => {
        const rows = requests.filter((r) => matches(r, where));
        rows.forEach((r) => Object.assign(r, data));
        return { count: rows.length };
      },
    ),
    aggregate: jest.fn(async ({ where }: { where: RequestWhere }) => ({
      _sum: {
        seats: requests.filter((r) => matches(r, where)).reduce((sum, r) => sum + r.seats, 0),
      },
    })),
  };

  const tx = {
    rideRequest,
    // Verrou de l'annonce : renvoie l'état de la ligne au moment où il est obtenu.
    $queryRaw: jest.fn(async () => {
      state.onLock?.();
      return [{ id: offer.id, status: offer.status, departure_at: offer.departureAt }];
    }),
  };

  const prisma = {
    rideOffer: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) =>
        where.id === offer.id
          ? {
              ...offer,
              requests: requests.map((r) => ({ ...r, passenger: person(r.passengerId) })),
            }
          : null,
      ),
    },
    rideRequest,
    user: { findUniqueOrThrow: jest.fn(async () => ({ phone: '+21698765432', trustScore: 1000 })) },
    $transaction: jest.fn(async <T>(work: (client: typeof tx) => Promise<T>) => work(tx)),
  };

  return { prisma, state };
}

/** Notifications simulées, avec la même déduplication que la base (user_id, dedupe_key). */
function fakeNotifications() {
  const keys = new Set<string>();
  const sent: { userId: string; type: string; key: string }[] = [];
  const notify = jest.fn(async (userId: string, content: { type: string }, key: string) => {
    if (keys.has(`${userId}|${key}`)) return null; // P2002 : « déjà envoyée »
    keys.add(`${userId}|${key}`);
    sent.push({ userId, type: content.type, key });
    return {};
  });
  return { notify, sent };
}

const p2002 = () =>
  new Prisma.PrismaClientKnownRequestError('Unique constraint failed', {
    code: 'P2002',
    clientVersion: 'test',
  });

describe('RidesService', () => {
  let db: ReturnType<typeof fakeRides>;
  let notifications: ReturnType<typeof fakeNotifications>;
  let service: RidesService;

  beforeEach(() => {
    db = fakeRides();
    notifications = fakeNotifications();
    service = new RidesService(db.prisma as never, notifications as never);
  });

  const minutesLater = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);
  const conflictMessage = async (attempt: Promise<unknown>) => {
    const error = await attempt.then(
      () => null,
      (e: unknown) => e,
    );
    expect(error).toBeInstanceOf(ConflictException);
    return (error as ConflictException).message;
  };

  describe('notification d’acceptation', () => {
    it('demande → acceptation → annulation → nouvelle demande → acceptation : deux notifications', async () => {
      await service.requestSeats(PASSENGER, OFFER, 1, NOW);
      const requestId = db.state.requests[0]!.id;
      await service.respond(DRIVER, OFFER, requestId, true, minutesLater(1));
      await service.cancelRequest(PASSENGER, OFFER, minutesLater(2));
      await service.requestSeats(PASSENGER, OFFER, 1, minutesLater(3));
      // La même ligne de demande est réutilisée…
      expect(db.state.requests).toHaveLength(1);
      await service.respond(DRIVER, OFFER, requestId, true, minutesLater(4));

      // …mais chaque acceptation a sa propre clé : aucune n'est perdue.
      const accepted = notifications.sent.filter((n) => n.type === 'RIDE_ACCEPTED');
      expect(accepted).toHaveLength(2);
      expect(accepted.every((n) => n.userId === PASSENGER)).toBe(true);
    });
  });

  describe('respond : annonce relue sous verrou', () => {
    beforeEach(async () => {
      await service.requestSeats(PASSENGER, OFFER, 1, NOW);
    });
    const requestId = () => db.state.requests[0]!.id;

    it('annonce annulée pendant la réponse : 409, demande inchangée, aucune notification', async () => {
      notifications.sent.length = 0;
      db.state.onLock = () => {
        db.state.offer.status = 'CANCELLED';
      };

      expect(await conflictMessage(service.respond(DRIVER, OFFER, requestId(), true, NOW))).toBe(
        'Ce trajet n’est plus ouvert.',
      );
      expect(db.state.requests[0]!.status).toBe('PENDING');
      expect(notifications.sent).toEqual([]);
    });

    it('départ passé au moment du verrou : 409', async () => {
      const late = new Date(db.state.offer.departureAt.getTime() - 1000);
      db.state.onLock = () => {
        db.state.offer.departureAt = new Date(late.getTime() - 60_000);
      };

      expect(await conflictMessage(service.respond(DRIVER, OFFER, requestId(), false, late))).toBe(
        'Ce trajet n’est plus ouvert.',
      );
      expect(db.state.requests[0]!.status).toBe('PENDING');
    });

    it('annonce ouverte : la réponse est enregistrée', async () => {
      const detail = await service.respond(DRIVER, OFFER, requestId(), true, NOW);
      expect(detail.requests[0]).toMatchObject({ status: 'ACCEPTED' });
    });
  });

  describe('requestSeats : demande en double refusée par la base', () => {
    it('P2002 (deux demandes simultanées) → 409, jamais 500', async () => {
      db.state.createError = p2002();

      expect(await conflictMessage(service.requestSeats(PASSENGER, OFFER, 1, NOW))).toBe(
        'Tu as déjà demandé une place pour ce trajet.',
      );
      expect(notifications.sent).toEqual([]);
    });

    it('une autre erreur de la base est relancée telle quelle', async () => {
      const failure = new Error('connexion perdue');
      db.state.createError = failure;

      await expect(service.requestSeats(PASSENGER, OFFER, 1, NOW)).rejects.toBe(failure);
    });
  });
});
