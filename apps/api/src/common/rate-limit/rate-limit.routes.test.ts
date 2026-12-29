// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';
import { type ExecutionContext, HttpException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';

import { AccountController } from '../../account/account.controller';
import { AlertsController } from '../../alerts/alerts.controller';
import { AuthController } from '../../auth/auth.controller';
import { WebAuthController } from '../../auth/web-auth.controller';
import { EmailVerificationController } from '../../email-verification/email-verification.controller';
import { FavoritesController } from '../../favorites/favorites.controller';
import { LiveController } from '../../live/live.controller';
import { NotificationsController } from '../../notifications/notifications.controller';
import { ProposalsController } from '../../proposals/proposals.controller';
import { ReportsController } from '../../reports/reports.controller';
import { RidesController } from '../../rides/rides.controller';
import { TripsController } from '../../trips/trips.controller';
import { UsersController } from '../../users/users.controller';
import { RATE_LIMIT_KEY, type RateLimitOverride } from './rate-limit.decorator';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitStore } from './rate-limit.store';

/**
 * Seuils attendus des routes limitées (même tableau que docs/SECURITE.md §3).
 * Une route d'écriture ajoutée ou modifiée doit apparaître ici.
 */
interface LimitedRoute {
  name: string;
  controller: { name: string; prototype: object };
  method: string;
  expected: RateLimitOverride;
}

function route<C extends object>(
  name: string,
  controller: { name: string; prototype: C },
  method: keyof C & string,
  expected: RateLimitOverride,
): LimitedRoute {
  return { name, controller, method, expected };
}

const perMinute = (max: number): RateLimitOverride => ({ max, windowSeconds: 60 });

const ROUTES: LimitedRoute[] = [
  // Toujours par adresse IP (un jeton envoyé ne donne pas de compteur neuf).
  route('POST /auth/register', AuthController, 'register', { by: 'ip' }),
  route('POST /auth/login', AuthController, 'login', { by: 'ip' }),
  route('POST /auth/web/login', WebAuthController, 'login', { by: 'ip' }),
  route('GET /auth/verify-email', EmailVerificationController, 'page', {
    by: 'ip',
    ...perMinute(20),
  }),
  // Par utilisateur connecté.
  route('POST /live/sessions', LiveController, 'start', perMinute(10)),
  // L'app envoie un lot toutes les 10 s : 30 par minute laisse de la marge
  // (renvois après une coupure réseau).
  route('POST /live/sessions/:id/positions', LiveController, 'addPositions', perMinute(30)),
  route('POST /reports', ReportsController, 'create', perMinute(5)),
  route('POST /reports/:id/votes', ReportsController, 'vote', perMinute(20)),
  route('PATCH /me', UsersController, 'update', perMinute(10)),
  route('POST /me/alerts', AlertsController, 'create', perMinute(20)),
  route('PUT /me/alerts/:id', AlertsController, 'update', perMinute(20)),
  route('DELETE /me/alerts/:id', AlertsController, 'remove', perMinute(20)),
  route('PUT /me/favorites/lines/:id', FavoritesController, 'addLine', perMinute(30)),
  route('DELETE /me/favorites/lines/:id', FavoritesController, 'removeLine', perMinute(30)),
  route('PUT /me/favorites/stops/:id', FavoritesController, 'addStop', perMinute(30)),
  route('DELETE /me/favorites/stops/:id', FavoritesController, 'removeStop', perMinute(30)),
  route('POST /me/push-devices', NotificationsController, 'registerDevice', perMinute(5)),
  route(
    'POST /me/push-devices/unregister',
    NotificationsController,
    'unregisterDevice',
    perMinute(5),
  ),
  route('POST /me/notifications/read', NotificationsController, 'markRead', perMinute(30)),
  route('POST /me/notifications/test', NotificationsController, 'test', perMinute(3)),
  // Un email de confirmation coûte (quota Brevo) : 3 par heure.
  route('POST /auth/verify-email/resend', EmailVerificationController, 'resend', {
    max: 3,
    windowSeconds: 3600,
  }),
  // Valeurs par défaut du .env (RATE_LIMIT_MAX / RATE_LIMIT_WINDOW_SECONDS : 5 par minute).
  route('DELETE /me', AccountController, 'delete', {}),
  route('POST /stops/proposals', ProposalsController, 'propose', perMinute(5)),
  route('POST /rides', RidesController, 'create', perMinute(5)),
  route('POST /rides/:id/requests', RidesController, 'request', perMinute(10)),
  route('POST /trips', TripsController, 'create', perMinute(10)),
  // Publique : comptée par IP pour un visiteur, par utilisateur s'il est connecté.
  route('GET /trips/:token', TripsController, 'status', perMinute(60)),
];

const handlerOf = (r: LimitedRoute) =>
  (r.controller.prototype as Record<string, (...args: never[]) => unknown>)[r.method]!;

/** Faux contexte : requête de l'utilisateur « userId » sur la route « r ». */
function contextFor(r: LimitedRoute, userId: string, ip = '10.0.0.1'): ExecutionContext {
  return {
    getHandler: () => handlerOf(r),
    getClass: () => r.controller,
    switchToHttp: () => ({
      getRequest: () => ({ ip, user: { id: userId } }),
      getResponse: () => ({ setHeader: () => undefined }),
    }),
  } as unknown as ExecutionContext;
}

describe('Routes limitées : seuils', () => {
  it.each(ROUTES.map((r) => [r.name, r] as const))('%s', (_name, r) => {
    const override = new Reflector().get<RateLimitOverride | undefined>(
      RATE_LIMIT_KEY,
      handlerOf(r),
    );
    expect(override).toEqual(r.expected);
  });
});

describe('Routes limitées par utilisateur : comportement avec le vrai guard', () => {
  let guard: RateLimitGuard;

  beforeEach(() => {
    jest.spyOn(Date, 'now').mockReturnValue(1_000_000);
    // Valeurs par défaut très hautes : seules les valeurs propres aux routes comptent.
    guard = new RateLimitGuard(new Reflector(), new RateLimitStore(), {
      max: 1000,
      windowSeconds: 60,
    });
  });

  afterEach(() => jest.restoreAllMocks());

  // Routes à seuil propre, comptées par utilisateur connecté.
  const perUser = ROUTES.filter((r) => r.expected.max !== undefined && r.expected.by !== 'ip');

  it.each(perUser.map((r) => [r.name, r] as const))(
    '%s : la requête de trop répond 429, un autre compte passe encore',
    (_name, r) => {
      const max = r.expected.max!;
      for (let i = 0; i < max; i++) {
        expect(guard.canActivate(contextFor(r, 'ines'))).toBe(true);
      }

      let status: number | null = null;
      try {
        guard.canActivate(contextFor(r, 'ines'));
      } catch (error) {
        status = error instanceof HttpException ? error.getStatus() : null;
      }
      expect(status).toBe(429);

      // Même adresse IP (CGNAT), autre compte : compteur séparé.
      expect(guard.canActivate(contextFor(r, 'salma'))).toBe(true);
    },
  );
});
