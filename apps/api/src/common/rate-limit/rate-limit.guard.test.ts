import { jest } from '@jest/globals';
import { type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import type { RateLimitOverride } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitStore } from './rate-limit.store';

class LoginController {
  login() {}
}

/** Faux contexte : requête venant de « ip », réponse qui mémorise ses en-têtes. */
function contextFor(
  ip: string,
  headers: Record<string, string> = {},
  userId?: string,
): ExecutionContext {
  return {
    getHandler: () => LoginController.prototype.login,
    getClass: () => LoginController,
    switchToHttp: () => ({
      getRequest: () => ({ ip, ...(userId && { user: { id: userId } }) }),
      getResponse: () => ({ setHeader: (name: string, value: string) => (headers[name] = value) }),
    }),
  } as unknown as ExecutionContext;
}

describe('RateLimitGuard', () => {
  let reflector: Reflector;
  let store: RateLimitStore;
  let guard: RateLimitGuard;
  let now: number;

  const limitRoute = (override: RateLimitOverride | undefined) =>
    jest.spyOn(reflector, 'getAllAndOverride').mockReturnValue(override);

  beforeEach(() => {
    // Horloge contrôlée : on avance le temps à la main.
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    reflector = new Reflector();
    store = new RateLimitStore();
    guard = new RateLimitGuard(reflector, store, { max: 3, windowSeconds: 60 });
  });

  afterEach(() => jest.restoreAllMocks());

  it('ne limite pas une route sans @RateLimit', () => {
    limitRoute(undefined);
    for (let i = 0; i < 10; i++) expect(guard.canActivate(contextFor('1.1.1.1'))).toBe(true);
  });

  it('bloque au-delà de la limite avec 429 et Retry-After', () => {
    limitRoute({});
    for (let i = 0; i < 3; i++) expect(guard.canActivate(contextFor('1.1.1.1'))).toBe(true);

    now += 15_000;
    const headers: Record<string, string> = {};
    try {
      guard.canActivate(contextFor('1.1.1.1', headers));
      throw new Error('aurait dû être bloqué');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      expect((error as HttpException).getStatus()).toBe(429);
    }
    expect(headers['Retry-After']).toBe('45');
  });

  it('compte chaque adresse IP séparément', () => {
    limitRoute({});
    for (let i = 0; i < 3; i++) guard.canActivate(contextFor('1.1.1.1'));
    expect(guard.canActivate(contextFor('2.2.2.2'))).toBe(true);
  });

  it('compte par utilisateur connecté, même derrière une IP partagée (CGNAT)', () => {
    limitRoute({});
    for (let i = 0; i < 3; i++) guard.canActivate(contextFor('100.64.0.1', {}, 'ines'));
    expect(() => guard.canActivate(contextFor('100.64.0.1', {}, 'ines'))).toThrow(HttpException);
    // Un autre abonné du même opérateur (même IP) n'est pas bloqué.
    expect(guard.canActivate(contextFor('100.64.0.1', {}, 'amira'))).toBe(true);
  });

  it("by: 'ip' compte par adresse IP, même avec un jeton (un compte neuf ne remet pas à zéro)", () => {
    limitRoute({ by: 'ip' });
    const hit = jest.spyOn(store, 'hit');
    // Trois requêtes, chacune avec le jeton d'un compte différent.
    for (let i = 0; i < 3; i++) {
      expect(guard.canActivate(contextFor('1.1.1.1', {}, `compte-${i}`))).toBe(true);
    }
    expect(() => guard.canActivate(contextFor('1.1.1.1', {}, 'compte-neuf'))).toThrow(
      HttpException,
    );
    const key = hit.mock.calls[0]![0];
    expect(key.split(':').slice(1).join(':')).toBe('ip:1.1.1.1');
  });

  it("by: 'auto' (par défaut) : par utilisateur s'il est connecté, sinon par IP", () => {
    limitRoute({ by: 'auto' });
    const hit = jest.spyOn(store, 'hit');
    guard.canActivate(contextFor('1.1.1.1', {}, 'ines'));
    guard.canActivate(contextFor('1.1.1.1'));
    expect(hit.mock.calls.map(([key]) => key.split(':').slice(1).join(':'))).toEqual([
      'user:ines',
      'ip:1.1.1.1',
    ]);
  });

  it('rouvre l’accès à la fin de la fenêtre', () => {
    limitRoute({});
    for (let i = 0; i < 3; i++) guard.canActivate(contextFor('1.1.1.1'));
    expect(() => guard.canActivate(contextFor('1.1.1.1'))).toThrow(HttpException);

    now += 60_000;
    expect(guard.canActivate(contextFor('1.1.1.1'))).toBe(true);
  });

  it('applique les valeurs propres à la route', () => {
    limitRoute({ max: 1 });
    expect(guard.canActivate(contextFor('1.1.1.1'))).toBe(true);
    expect(() => guard.canActivate(contextFor('1.1.1.1'))).toThrow(HttpException);
  });

  it('nettoie les fenêtres expirées pour borner la mémoire', () => {
    limitRoute({});
    guard.canActivate(contextFor('1.1.1.1'));
    guard.canActivate(contextFor('2.2.2.2'));
    expect(store.size).toBe(2);

    now += 120_000;
    guard.canActivate(contextFor('3.3.3.3'));
    expect(store.size).toBe(1);
  });
});

describe('RateLimitStore — peek et reset', () => {
  let now: number;

  beforeEach(() => {
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => jest.restoreAllMocks());

  it('peek lit le compteur sans le changer, et 0 hors fenêtre', () => {
    const store = new RateLimitStore();
    expect(store.peek('cle')).toBe(0);
    store.hit('cle', 60_000);
    store.hit('cle', 60_000);
    expect(store.peek('cle')).toBe(2);
    expect(store.peek('cle')).toBe(2);
    now += 60_000;
    expect(store.peek('cle')).toBe(0);
  });

  it('reset efface le compteur', () => {
    const store = new RateLimitStore();
    store.hit('cle', 60_000);
    store.reset('cle');
    expect(store.peek('cle')).toBe(0);
    expect(store.hit('cle', 60_000).count).toBe(1);
  });
});
