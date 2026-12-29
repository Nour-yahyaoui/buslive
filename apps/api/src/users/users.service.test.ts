// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';

import type { User } from '../generated/prisma/client';
import { UsersService } from './users.service';

const DAY = 24 * 60 * 60 * 1000;
const createdAt = new Date('2026-12-01T10:00:00.000Z');
const now = new Date('2026-12-28T10:00:00.000Z');

const user = (overrides: Partial<User> = {}): User =>
  ({
    id: 'u1',
    email: 'passager@example.tn',
    displayName: 'Passager',
    passwordHash: 'empreinte-argon2',
    role: 'USER',
    locale: 'fr',
    phone: null,
    notifyReportOutcome: true,
    emailVerifiedAt: null,
    verificationReminderSentAt: new Date(createdAt.getTime() + 3 * DAY),
    deletionNoticeSentAt: createdAt,
    createdAt,
    ...overrides,
  }) as User;

/** UsersService avec DELETE_UNVERIFIED_ACCOUNTS activée ou non (seule variable lue). */
const service = (deletionEnabled: boolean) =>
  new UsersService(
    {} as never,
    {
      get: jest.fn((key: string) =>
        key === 'DELETE_UNVERIFIED_ACCOUNTS' ? deletionEnabled : undefined,
      ),
    } as never,
  );

describe('UsersService.toProfile', () => {
  it('ne renvoie jamais l’empreinte du mot de passe', () => {
    expect(service(false).toProfile(user())).not.toHaveProperty('passwordHash');
  });

  it('suppression automatique désactivée (par défaut) : aucun compte n’est menacé', () => {
    expect(service(false).toProfile(user(), now)).toMatchObject({
      emailVerified: false,
      deletionFrom: null,
    });
  });

  it('suppression activée : date de suppression d’un compte simple non confirmé et prévenu', () => {
    // Prévenu à la création, relancé à 3 jours : 30 jours après la création.
    expect(service(true).toProfile(user(), now).deletionFrom).toBe(
      new Date(createdAt.getTime() + 30 * DAY).toISOString(),
    );
    expect(service(true).toProfile(user({ emailVerifiedAt: now }), now).deletionFrom).toBeNull();
    // Les modérateurs et administrateurs ne sont jamais supprimés automatiquement.
    expect(service(true).toProfile(user({ role: 'MODERATOR' }), now).deletionFrom).toBeNull();
  });

  it('suppression activée, mais aucun email ne l’a encore annoncée : pas de date', () => {
    // Ancien compte : l'annonce part au prochain passage de la tâche quotidienne.
    expect(
      service(true).toProfile(user({ deletionNoticeSentAt: null }), now).deletionFrom,
    ).toBeNull();
  });
});
