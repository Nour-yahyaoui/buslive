// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { projectOnRoute, TRUST_RULES } from '@buslive/shared';
import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';

import { LiveEvents } from './live.events';
import { type ActiveSharer, LiveRegistry } from './live.registry';
import { LiveService } from './live.service';
import type { RouteData } from './route-cache.service';

const NOW = Date.parse('2026-12-15T10:00:00Z');
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Partage commencé il y a 4 h : au-delà de la durée maximale, il doit être clos. */
function expiredSharer(sessionId: string): ActiveSharer {
  return {
    sessionId,
    userId: `user-${sessionId}`,
    lineId: 'line-1',
    directionId: 'direction-1',
    startedAt: NOW - 4 * HOUR,
    weight: 1,
    last: null,
    outOfWindowRefusals: 0,
  };
}

/** Ligne de la table live_sessions, telle que la simulation la garde. */
interface SessionRow {
  id: string;
  userId: string;
  lineId: string;
  directionId: string;
  status: 'ACTIVE' | 'ENDED';
  endReason: string | null;
  startedAt: Date;
  endedAt: Date | null;
  acceptedPositions: number;
  rejectedPositions: number;
}

type Where = { id?: string; userId?: string; status?: string };
type Args = { where: Where; data?: Partial<SessionRow> };

/**
 * Table live_sessions simulée EN MÉMOIRE : les tests ne dépendent pas de la
 * méthode Prisma choisie (update ou updateMany conditionnel), seulement de
 * l'état obtenu. « failOnce » : la prochaine écriture de ce partage échoue.
 */
function fakeLiveSessions() {
  const rows = new Map<string, SessionRow>();
  const failOnce = new Set<string>();
  /** Partages dont la clôture a été tentée, dans l'ordre. */
  const closeAttempts: string[] = [];

  const write = (id: string) => {
    closeAttempts.push(id);
    if (failOnce.delete(id)) throw new Error('connexion perdue');
  };
  const matches = (row: SessionRow, where: Where) =>
    (!where.id || row.id === where.id) &&
    (!where.userId || row.userId === where.userId) &&
    (!where.status || row.status === where.status);

  const liveSession = {
    update: jest.fn(async ({ where, data }: Args) => {
      write(where.id!);
      const row = rows.get(where.id!);
      if (!row) throw new Error('introuvable');
      for (const [field, value] of Object.entries(data ?? {})) {
        const record = row as unknown as Record<string, unknown>;
        record[field] =
          value && typeof value === 'object' && 'increment' in value
            ? Number(record[field]) + Number(value.increment)
            : value;
      }
      return { ...row };
    }),
    updateMany: jest.fn(async ({ where, data }: Args) => {
      if (where.id) write(where.id);
      let count = 0;
      for (const row of rows.values()) {
        if (!matches(row, where)) continue;
        Object.assign(row, data);
        count++;
      }
      return { count };
    }),
    findFirst: jest.fn(async ({ where }: Args) => {
      const row = [...rows.values()].find((r) => matches(r, where));
      return row ? { ...row } : null;
    }),
    findUnique: jest.fn(async ({ where }: Args) => {
      const row = rows.get(where.id!);
      return row ? { ...row } : null;
    }),
    findUniqueOrThrow: jest.fn(async ({ where }: Args) => {
      const row = rows.get(where.id!);
      if (!row) throw new Error('introuvable');
      return { ...row };
    }),
  };

  const add = (id: string, overrides: Partial<SessionRow> = {}) =>
    rows.set(id, {
      id,
      userId: `user-${id}`,
      lineId: 'line-1',
      directionId: 'direction-1',
      status: 'ACTIVE',
      endReason: null,
      startedAt: new Date(NOW - 4 * HOUR),
      endedAt: null,
      acceptedPositions: 0,
      rejectedPositions: 0,
      ...overrides,
    });

  return { liveSession, rows, failOnce, closeAttempts, add };
}

/**
 * Parcours simplifié : une ligne droite d'environ 1,8 km vers l'est, à Mahdia.
 * Arrêt de départ à 0 min, terminus à 20 min.
 */
const START = { latitude: 35.5, longitude: 11.05 };
const TERMINUS = { latitude: 35.5, longitude: 11.07 };
const ROUTE: RouteData = {
  lineId: 'line-1',
  directionId: 'direction-1',
  shape: [START, TERMINUS],
  milestones: [
    { distanceAlongMeters: 0, minutesFromStart: 0 },
    {
      distanceAlongMeters: projectOnRoute(TERMINUS, [START, TERMINUS]).distanceAlongMeters,
      minutesFromStart: 20,
    },
  ],
  stops: [
    { stopId: 'stop-start', minutesFromStart: 0 },
    { stopId: 'stop-terminus', minutesFromStart: 20 },
  ],
  terminus: { ...TERMINUS, minutesFromStart: 20 },
};

/** Position mesurée il y a « secondsAgo » secondes, à « ratio » du parcours. */
const sample = (ratio: number, secondsAgo: number, accuracy = 10) => ({
  latitude: START.latitude,
  longitude: START.longitude + (TERMINUS.longitude - START.longitude) * ratio,
  accuracy,
  recordedAt: new Date(NOW - secondsAgo * 1000).toISOString(),
});

/**
 * Aller-retour par la même rue : 1 000 m vers l'est, 10 m vers le nord, puis
 * 1 000 m vers l'ouest (voie du retour décalée de 10 m). Longueur : ~2 010 m.
 */
const METERS_PER_DEGREE_LAT = 111_320;
const metersPerDegreeLng = METERS_PER_DEGREE_LAT * Math.cos((START.latitude * Math.PI) / 180);
/** Point à « east » m à l'est et « north » m au nord du départ. */
const loopAt = (east: number, north: number) => ({
  latitude: START.latitude + north / METERS_PER_DEGREE_LAT,
  longitude: START.longitude + east / metersPerDegreeLng,
});
const LOOP: RouteData = {
  lineId: 'line-1',
  directionId: 'direction-1',
  shape: [loopAt(0, 0), loopAt(1000, 0), loopAt(1000, 10), loopAt(0, 10)],
  milestones: [
    { distanceAlongMeters: 0, minutesFromStart: 0 },
    { distanceAlongMeters: 2010, minutesFromStart: 20 },
  ],
  stops: [
    { stopId: 'stop-depart', minutesFromStart: 0 },
    { stopId: 'stop-milieu', minutesFromStart: 10 },
    { stopId: 'stop-retour', minutesFromStart: 20 },
  ],
  terminus: { ...loopAt(0, 10), minutesFromStart: 20 },
};
const loopSample = (east: number, north: number, secondsAgo: number, accuracy = 10) => ({
  ...loopAt(east, north),
  accuracy,
  recordedAt: new Date(NOW - secondsAgo * 1000).toISOString(),
});

describe('LiveService', () => {
  const broadcaster = { schedule: jest.fn() };
  const routes = { get: jest.fn(async () => ROUTE) };
  let db: ReturnType<typeof fakeLiveSessions>;
  let registry: LiveRegistry;
  let events: LiveEvents;
  let service: LiveService;
  let logError: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    jest.clearAllMocks();
    logError = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    db = fakeLiveSessions();
    registry = new LiveRegistry();
    events = new LiveEvents();
    service = new LiveService(
      { liveSession: db.liveSession } as never,
      routes as never,
      registry,
      broadcaster as never,
      events,
    );
  });

  afterEach(() => {
    service.onModuleDestroy();
    logError.mockRestore();
    jest.useRealTimers();
  });

  /** Partage en cours, à la fois en base et dans le registre. */
  function addSharing(id: string, overrides: Partial<SessionRow> = {}) {
    db.add(id, overrides);
    registry.add(expiredSharer(id));
  }

  describe('ménage des partages', () => {
    it('une clôture qui échoue ne bloque pas les suivantes', async () => {
      for (const id of ['s1', 's2', 's3']) addSharing(id);
      db.failOnce.add('s1');

      await expect(service.sweep(NOW)).resolves.toBeUndefined();

      // Les trois partages ont été traités, malgré l'échec du premier.
      expect(db.closeAttempts).toEqual(['s1', 's2', 's3']);
      expect(db.rows.get('s1')?.status).toBe('ACTIVE');
      expect(db.rows.get('s2')?.status).toBe('ENDED');
      expect(db.rows.get('s3')?.status).toBe('ENDED');
      expect(broadcaster.schedule).toHaveBeenCalledTimes(2);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('connexion perdue'));
    });

    it('un partage dont la clôture a échoué reste au registre et est réessayé au ménage suivant', async () => {
      for (const id of ['s1', 's2']) addSharing(id);
      db.failOnce.add('s1');

      await service.sweep(NOW);
      // s1 n'est pas clos en base : il ne doit pas disparaître de la mémoire.
      expect(registry.all().map((s) => s.sessionId)).toEqual(['s1']);

      await service.sweep(NOW + MINUTE);
      expect(registry.all()).toEqual([]);
      expect(db.closeAttempts).toEqual(['s1', 's2', 's1']);
      expect(db.rows.get('s1')?.status).toBe('ENDED');
    });

    it("le minuteur journalise l'erreur du ménage au lieu d'arrêter le processus", async () => {
      jest.useFakeTimers({ now: NOW });
      await service.onModuleInit();
      jest.spyOn(service, 'sweep').mockRejectedValue(new Error('base indisponible'));

      // Une minute plus tard, le ménage échoue : l'erreur doit être interceptée.
      await jest.advanceTimersByTimeAsync(60_000);

      expect(service.sweep).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('base indisponible'));
    });
  });

  describe('récompense du partage', () => {
    /** Partage récompensable : assez long et assez de positions acceptées. */
    const rewardable = {
      userId: 'ines',
      startedAt: new Date(Date.now() - 30 * MINUTE),
      acceptedPositions: TRUST_RULES.sharingMinAcceptedPositions + 5,
    };

    it('un arrêt volontaire réussi est récompensé', async () => {
      addSharing('s1', rewardable);
      const completed = jest.fn();
      events.on('sharingCompleted', completed);

      const ended = await service.end('ines', 's1');

      expect(ended.status).toBe('ENDED');
      expect(completed).toHaveBeenCalledTimes(1);
      expect(completed).toHaveBeenCalledWith({ userId: 'ines', sessionId: 's1' });
    });

    it('deux arrêts en parallèle ne récompensent qu’une fois', async () => {
      addSharing('s1', rewardable);
      const completed = jest.fn();
      events.on('sharingCompleted', completed);

      // Les deux appels lisent « en cours » avant que l'un d'eux ne clôture.
      const [first, second] = await Promise.all([
        service.end('ines', 's1'),
        service.end('ines', 's1'),
      ]);

      expect(first.status).toBe('ENDED');
      expect(second.status).toBe('ENDED');
      expect(completed).toHaveBeenCalledTimes(1);
      expect(db.rows.get('s1')?.endReason).toBe('USER');
    });

    it('le ménage pendant l’appui sur « Arrêter » : un seul motif de fin, pas de récompense en double', async () => {
      // Partage récompensable mais trop long : le ménage le clôt (MAX_DURATION).
      const startedAt = Date.now() - 4 * HOUR;
      db.add('s1', { ...rewardable, startedAt: new Date(startedAt) });
      registry.add({ ...expiredSharer('s1'), userId: 'ines', startedAt });
      const completed = jest.fn();
      events.on('sharingCompleted', completed);

      await Promise.all([service.sweep(Date.now()), service.end('ines', 's1')]);

      // Le premier arrivé l'emporte ; le second ne réécrit pas le motif. La
      // récompense correspond au motif enregistré : versée seulement pour « USER ».
      const row = db.rows.get('s1')!;
      expect(row.status).toBe('ENDED');
      expect(completed.mock.calls.length).toBe(row.endReason === 'USER' ? 1 : 0);
      expect(registry.all()).toEqual([]);
    });
  });

  describe('lot de positions', () => {
    const startedAt = NOW - 5 * MINUTE;

    /** Partage en cours sur l'aller-retour, dernière position connue donnée. */
    function addLoopSharing(
      id: string,
      east: number,
      north: number,
      along: number,
      secondsAgo: number,
    ) {
      routes.get.mockResolvedValueOnce(LOOP);
      db.add(id, { userId: 'ines', startedAt: new Date(startedAt) });
      registry.add({
        ...expiredSharer(id),
        userId: 'ines',
        startedAt,
        last: {
          position: loopAt(east, north),
          recordedAt: NOW - secondsAgo * 1000,
          distanceAlongMeters: along,
          progressMinutes: (along / 2010) * 20,
        },
      });
    }

    it('aller-retour : un bus du retour, GPS plus près de l’aller, reste sur le retour', async () => {
      addLoopSharing('s1', 360, 10, 1650, 30); // sur le retour, à ~1 650 m
      const result = await service.addPositions(
        'ines',
        's1',
        { points: [loopSample(300, 3, 10)] }, // 7 m du retour, 3 m de l'aller
        new Date(NOW),
      );
      expect(result.accepted).toBe(1);
      // ~1 710 m (retour), et non ~300 m (aller).
      expect(registry.get('s1')!.last!.distanceAlongMeters).toBeGreaterThan(1690);
      expect(registry.get('s1')!.last!.distanceAlongMeters).toBeLessThan(1730);
    });

    it('aller-retour : juste après un passage sur l’aller, un point de la voie du retour reste sur l’aller', async () => {
      addLoopSharing('s1', 290, 0, 290, 20); // sur l'aller, à ~290 m
      await service.addPositions(
        'ines',
        's1',
        { points: [loopSample(300, 10, 10)] },
        new Date(NOW),
      );
      expect(registry.get('s1')!.last!.distanceAlongMeters).toBeLessThan(400);
    });

    it('première position au départ d’une boucle (départ = arrivée) : placée au départ, pas au terminus', async () => {
      routes.get.mockResolvedValueOnce(LOOP);
      addFreshSharing('s1');
      // 6 m du départ, 4 m de l'arrivée : au plus proche, le partage s'arrêterait (« terminus »).
      const result = await service.addPositions(
        'ines',
        's1',
        { points: [loopSample(5, 6, 10)] },
        new Date(NOW),
      );
      expect(result.accepted).toBe(1);
      expect(result.session.status).toBe('ACTIVE');
      expect(registry.get('s1')!.last!.distanceAlongMeters).toBeLessThan(50);
    });

    describe('première position mal placée : retour à la recherche sur tout le tracé', () => {
      // Le bus a été placé par erreur sur l'aller (300 m), alors qu'il roule sur le
      // retour vers l'ouest, vers le terminus. Tant qu'il reste à moins de 20 m de
      // la voie de l'aller, il y est suivi (sans avancer) ; ensuite, ses positions
      // sont « hors fenêtre ».
      const wronglyPlaced = () => addLoopSharing('s1', 300, 0, 300, 60);
      const send = (points: ReturnType<typeof loopSample>[]) =>
        service.addPositions('ines', 's1', { points }, new Date(NOW));

      it('après 3 refus « hors fenêtre », la position suivante est cherchée partout', async () => {
        wronglyPlaced();
        const passed = jest.fn();
        events.on('stopPassed', passed);

        const result = await send([
          loopSample(250, 10, 40),
          loopSample(240, 10, 35),
          loopSample(230, 10, 30),
          loopSample(220, 10, 25),
        ]);

        expect(result.accepted).toBe(1);
        expect(result.onRoute).toBe(true); // le passager est bien sur le tracé
        // ~1 790 m (retour), et non plus ~300 m (aller).
        expect(registry.get('s1')!.last!.distanceAlongMeters).toBeGreaterThan(1750);
        expect(registry.get('s1')!.outOfWindowRefusals).toBe(0);
        // Saut de 3 à ~17,8 min (au-delà de l'arrêt à 10 min) : on ne sait pas par
        // où le bus est passé, aucun passage d'arrêt n'est annoncé.
        expect(passed).not.toHaveBeenCalled();
      });

      it('les autres refus (ici, précision de 500 m) ne comptent pas', async () => {
        wronglyPlaced();
        const first = await send([
          loopSample(250, 10, 50),
          loopSample(240, 10, 45),
          loopSample(235, 10, 40, 500), // refusée pour la précision : ne compte pas
          loopSample(230, 10, 35),
        ]);
        expect(first.accepted).toBe(0);
        expect(registry.get('s1')!.outOfWindowRefusals).toBe(3);

        routes.get.mockResolvedValueOnce(LOOP); // second envoi : même tracé
        const next = await send([loopSample(220, 10, 20)]);
        expect(next.accepted).toBe(1);
        expect(registry.get('s1')!.last!.distanceAlongMeters).toBeGreaterThan(1750);
      });

      it('une position acceptée remet le compte à zéro', async () => {
        wronglyPlaced();
        await send([
          loopSample(250, 10, 50),
          loopSample(240, 10, 45),
          loopSample(320, 0, 30), // sur l'aller, dans la fenêtre : acceptée
        ]);
        expect(registry.get('s1')!.outOfWindowRefusals).toBe(0);
        expect(registry.get('s1')!.last!.distanceAlongMeters).toBeLessThan(400);
      });
    });

    it('recul du GPS de 15 m : position acceptée, mais le bus ne recule pas', async () => {
      addLoopSharing('s1', 300, 10, 1710, 20);
      const result = await service.addPositions(
        'ines',
        's1',
        { points: [loopSample(315, 10, 10)] }, // ~1 695 m : 15 m en arrière
        new Date(NOW),
      );
      expect(result.accepted).toBe(1);
      const last = registry.get('s1')!.last!;
      expect(last.recordedAt).toBe(NOW - 10_000); // la position compte (bus encore « frais »)
      expect(last.distanceAlongMeters).toBeCloseTo(1710, 0); // mais l'avancement est gardé
    });

    /** Partage commencé il y a 5 min, sans position encore. */
    function addFreshSharing(id: string) {
      db.add(id, { userId: 'ines', startedAt: new Date(startedAt) });
      registry.add({ ...expiredSharer(id), userId: 'ines', startedAt });
    }

    it('aucune position acceptée : rien n’est écrit en base, réponse construite depuis la mémoire', async () => {
      addFreshSharing('s1');

      const result = await service.addPositions(
        'ines',
        's1',
        { points: [sample(0.1, 30, 500), sample(0.2, 20, 500)] }, // précision de 500 m
        new Date(NOW),
      );

      expect(db.liveSession.update).not.toHaveBeenCalled();
      expect(db.liveSession.updateMany).not.toHaveBeenCalled();
      expect(broadcaster.schedule).not.toHaveBeenCalled();
      expect(result).toEqual({
        accepted: 0,
        rejected: 2,
        onRoute: true,
        sharersOnVehicle: 0,
        session: {
          id: 's1',
          lineId: 'line-1',
          directionId: 'direction-1',
          status: 'ACTIVE',
          endReason: null,
          startedAt: new Date(startedAt).toISOString(),
        },
      });
    });

    it('au moins une position acceptée : compteurs et dernière position écrits comme avant', async () => {
      addFreshSharing('s1');

      const result = await service.addPositions(
        'ines',
        's1',
        { points: [sample(0.2, 20), sample(0.25, 10, 500)] },
        new Date(NOW),
      );

      expect(result).toMatchObject({ accepted: 1, rejected: 1, session: { status: 'ACTIVE' } });
      expect(db.liveSession.update).toHaveBeenCalledTimes(1);
      expect(db.rows.get('s1')).toMatchObject({ acceptedPositions: 1, rejectedPositions: 1 });
      expect(broadcaster.schedule).toHaveBeenCalledWith('line-1');
    });

    it('arrivée au terminus : la réponse donne le partage clos (TERMINUS)', async () => {
      addFreshSharing('s1');

      const result = await service.addPositions(
        'ines',
        's1',
        { points: [sample(1, 10)] },
        new Date(NOW),
      );

      expect(result.session).toEqual({
        id: 's1',
        lineId: 'line-1',
        directionId: 'direction-1',
        status: 'ENDED',
        endReason: 'TERMINUS',
        startedAt: new Date(startedAt).toISOString(),
      });
      expect(registry.all()).toEqual([]);
    });
  });
});
