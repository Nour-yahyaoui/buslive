// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { randomUUID } from 'node:crypto';

import { jest } from '@jest/globals';
import { UnauthorizedException } from '@nestjs/common';

import { hashToken, RefreshTokenService } from './refresh-token.service';

/** Ligne de la table refresh_tokens, telle que la simulation la garde. */
interface TokenRow {
  id: string;
  userId: string;
  tokenHash: string;
  familyId: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedById: string | null;
  userAgent: string | null;
}

type Where = Partial<Pick<TokenRow, 'id' | 'tokenHash' | 'familyId' | 'userId' | 'revokedAt'>>;

/**
 * Table refresh_tokens simulée EN MÉMOIRE. Les transactions s'exécutent l'une
 * après l'autre (comme avec les verrous de ligne de PostgreSQL) et sont annulées
 * en cas d'erreur (retour à l'état d'avant la transaction).
 */
function fakeRefreshTokens() {
  let rows = new Map<string, TokenRow>();
  const matches = (row: TokenRow, where: Where) =>
    Object.entries(where).every(([key, value]) => row[key as keyof TokenRow] === value);

  const refreshToken = {
    findUnique: jest.fn(async ({ where }: { where: Where }) => {
      const row = [...rows.values()].find((r) => matches(r, where));
      return row ? { ...row } : null;
    }),
    create: jest.fn(
      async ({ data }: { data: Omit<TokenRow, 'id' | 'revokedAt' | 'replacedById'> }) => {
        const row: TokenRow = {
          id: randomUUID(),
          revokedAt: null,
          replacedById: null,
          ...data,
          userAgent: data.userAgent ?? null,
        };
        rows.set(row.id, row);
        return { ...row };
      },
    ),
    updateMany: jest.fn(async ({ where, data }: { where: Where; data: Partial<TokenRow> }) => {
      let count = 0;
      for (const row of rows.values()) {
        if (!matches(row, where)) continue;
        Object.assign(row, data);
        count++;
      }
      return { count };
    }),
  };

  let queue: Promise<unknown> = Promise.resolve();
  const $transaction = jest.fn(<T>(work: (tx: unknown) => Promise<T>): Promise<T> => {
    const run = queue.then(async () => {
      const snapshot = new Map([...rows].map(([id, row]) => [id, { ...row }]));
      try {
        return await work({ refreshToken });
      } catch (error) {
        rows = snapshot; // annulation
        throw error;
      }
    });
    queue = run.catch(() => undefined);
    return run;
  });

  return {
    prisma: { refreshToken, $transaction },
    rows: () => [...rows.values()],
    byToken: (token: string) => [...rows.values()].find((r) => r.tokenHash === hashToken(token))!,
  };
}

describe('RefreshTokenService.rotate — fenêtre de grâce', () => {
  let db: ReturnType<typeof fakeRefreshTokens>;
  let service: RefreshTokenService;
  let warn: ReturnType<typeof jest.spyOn>;

  beforeEach(() => {
    db = fakeRefreshTokens();
    service = new RefreshTokenService(db.prisma as never, { get: () => 30 } as never);
    // Le service journalise les réutilisations : silence pendant les tests.
    warn = jest
      .spyOn((service as unknown as { logger: { warn: (m: string) => void } }).logger, 'warn')
      .mockImplementation(() => undefined);
  });

  afterEach(() => warn.mockRestore());

  /** Recule la révocation d'un jeton de « seconds » secondes. */
  const revokedSecondsAgo = (token: string, seconds: number) => {
    db.byToken(token).revokedAt = new Date(Date.now() - seconds * 1000);
  };
  const activeTokens = () => db.rows().filter((r) => !r.revokedAt);

  /** Session ouverte puis une rotation : A (ancien) → B (actuel). */
  async function rotatedOnce() {
    const a = (await service.issue('ines')).token;
    const b = (await service.rotate(a)).token;
    return { a, b };
  }

  it('ancien jeton rejoué 1 s après la rotation (réponse perdue) : nouveau jeton, session active', async () => {
    const { a, b } = await rotatedOnce();
    revokedSecondsAgo(a, 1);

    const c = await service.rotate(a);

    expect(c.userId).toBe('ines');
    // Le successeur B est révoqué, C le remplace dans la même famille.
    expect(db.byToken(b).revokedAt).not.toBeNull();
    expect(activeTokens().map((r) => r.tokenHash)).toEqual([hashToken(c.token)]);
    expect(db.byToken(c.token).familyId).toBe(db.byToken(a).familyId);
    // La session continue normalement avec C.
    await expect(service.rotate(c.token)).resolves.toMatchObject({ userId: 'ines' });
  });

  it('29 s après : encore dans la fenêtre', async () => {
    const { a } = await rotatedOnce();
    revokedSecondsAgo(a, 29);

    await expect(service.rotate(a)).resolves.toMatchObject({ userId: 'ines' });
  });

  it('31 s après : réutilisation, toute la famille est révoquée (401)', async () => {
    const { a, b } = await rotatedOnce();
    revokedSecondsAgo(a, 31);

    await expect(service.rotate(a)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(activeTokens()).toEqual([]);
    await expect(service.rotate(b)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('jeton révoqué par une déconnexion : jamais de grâce (401)', async () => {
    const a = (await service.issue('ines')).token;
    await service.revokeSession(a);

    await expect(service.rotate(a)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('déconnexion après la rotation : l’ancien jeton ne rouvre pas la session (401)', async () => {
    const { a, b } = await rotatedOnce();
    await service.revokeSession(b);

    await expect(service.rotate(a)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(activeTokens()).toEqual([]);
  });

  it('la grâce ne sert qu’une fois : un second rejeu révoque la famille', async () => {
    const { a } = await rotatedOnce();
    const c = await service.rotate(a);

    await expect(service.rotate(a)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(activeTokens()).toEqual([]);
    await expect(service.rotate(c.token)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('deux rotations simultanées du même jeton : les deux répondent, un seul jeton reste actif', async () => {
    const a = (await service.issue('ines')).token;

    const [first, second] = await Promise.all([service.rotate(a), service.rotate(a)]);

    expect(first.token).not.toBe(second.token);
    // La seconde passe par la grâce : elle remplace le jeton donné à la première.
    expect(activeTokens().map((r) => r.tokenHash)).toEqual([hashToken(second.token)]);
  });

  it('deux rejeux simultanés dans la fenêtre : un seul nouveau jeton, l’autre révoque la famille', async () => {
    const { a } = await rotatedOnce();

    const results = await Promise.allSettled([service.rotate(a), service.rotate(a)]);

    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(activeTokens()).toEqual([]);
  });

  it('jeton inconnu : 401, rien n’est révoqué', async () => {
    const a = (await service.issue('ines')).token;

    await expect(service.rotate('x'.repeat(43))).rejects.toBeInstanceOf(UnauthorizedException);
    expect(db.byToken(a).revokedAt).toBeNull();
  });
});
