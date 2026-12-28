// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { LIVE_EVENTS } from '@buslive/shared';
import { jest } from '@jest/globals';

import { VISIBLE_LINE } from '../network/network.filters';
import { lineRoom } from './live.broadcaster';
import { LiveGateway } from './live.gateway';
import { LiveRegistry } from './live.registry';

const LINE = '0b6f3f9e-1c2d-4e5f-8a9b-0c1d2e3f4a5b';
const UNKNOWN = '9d8c7b6a-5f4e-4d3c-8b2a-1f0e9d8c7b6a';

/** Identifiant de ligne n° i (UUID valide). */
const lineId = (i: number) => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;

/** Faux socket : seules les salles, join et emit servent ici. */
function fakeClient() {
  // Socket.io met toujours le socket dans une salle à son propre identifiant.
  const rooms = new Set<string>(['socket-id']);
  return {
    rooms,
    join: jest.fn(async (room: string) => {
      rooms.add(room);
    }),
    emit: jest.fn(),
  };
}

describe('LiveGateway.watchLine', () => {
  const visibleLines = new Set<string>();
  const prisma = {
    line: {
      findFirst: jest.fn(async ({ where }: { where: { id: string } }) =>
        visibleLines.has(where.id) ? { id: where.id } : null,
      ),
    },
  };
  let gateway: LiveGateway;

  beforeEach(() => {
    jest.clearAllMocks();
    visibleLines.clear();
    visibleLines.add(LINE);
    gateway = new LiveGateway(new LiveRegistry(), {} as never, prisma as never);
  });

  const watch = (client: ReturnType<typeof fakeClient>, body: unknown) =>
    gateway.watchLine(client as never, body);

  it('ligne visible : rejoint la salle et envoie l’état actuel', async () => {
    const client = fakeClient();

    expect(await watch(client, { lineId: LINE })).toEqual({ ok: true });
    expect(client.rooms.has(lineRoom(LINE))).toBe(true);
    expect(client.emit).toHaveBeenCalledWith(LIVE_EVENTS.vehicles, {
      lineId: LINE,
      vehicles: [],
    });
    // Seules les lignes visibles (actives, gouvernorat actif) sont acceptées.
    expect(prisma.line.findFirst).toHaveBeenCalledWith({
      where: { id: LINE, ...VISIBLE_LINE },
      select: { id: true },
    });
  });

  it('ligne inconnue ou masquée : NOT_FOUND, aucune salle rejointe', async () => {
    const client = fakeClient();

    expect(await watch(client, { lineId: UNKNOWN })).toEqual({ ok: false, error: 'NOT_FOUND' });
    expect(client.join).not.toHaveBeenCalled();
    expect(client.emit).not.toHaveBeenCalled();
    expect([...client.rooms]).toEqual(['socket-id']);
  });

  it('demande mal formée : refusée sans interroger la base', async () => {
    const client = fakeClient();

    expect(await watch(client, { lineId: 'pas-un-uuid' })).toEqual({ ok: false });
    expect(prisma.line.findFirst).not.toHaveBeenCalled();
  });

  it('au plus 20 lignes : la 21e répond TOO_MANY_LINES, sans requête en base', async () => {
    const client = fakeClient();
    for (let i = 1; i <= 20; i++) {
      visibleLines.add(lineId(i));
      expect(await watch(client, { lineId: lineId(i) })).toEqual({ ok: true });
    }
    prisma.line.findFirst.mockClear();
    client.join.mockClear();

    expect(await watch(client, { lineId: LINE })).toEqual({
      ok: false,
      error: 'TOO_MANY_LINES',
    });
    expect(prisma.line.findFirst).not.toHaveBeenCalled();
    expect(client.join).not.toHaveBeenCalled();
    // La salle propre au socket ne compte pas dans la limite.
    expect(client.rooms.size).toBe(21);
  });

  it('au plafond, suivre à nouveau une ligne déjà suivie reste possible', async () => {
    const client = fakeClient();
    for (let i = 1; i <= 20; i++) {
      visibleLines.add(lineId(i));
      await watch(client, { lineId: lineId(i) });
    }

    // Ex. reconnexion de l'app : elle renvoie « watch:line » pour ses lignes.
    expect(await watch(client, { lineId: lineId(5) })).toEqual({ ok: true });
  });
});
