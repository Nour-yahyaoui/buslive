// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';

import type { User } from '../generated/prisma/client';
import { UsersService } from './users.service';

const createdAt = new Date('2026-12-01T10:00:00.000Z');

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
    verificationReminderSentAt: null,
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
    expect(service(false).toProfile(user())).toMatchObject({
      emailVerified: false,
      deletedIfUnverified: false,
    });
  });

  it('suppression activée : seulement un compte simple dont l’adresse n’est pas confirmée', () => {
    expect(service(true).toProfile(user()).deletedIfUnverified).toBe(true);
    expect(service(true).toProfile(user({ emailVerifiedAt: createdAt })).deletedIfUnverified).toBe(
      false,
    );
    // Les modérateurs et administrateurs ne sont jamais supprimés automatiquement.
    expect(service(true).toProfile(user({ role: 'MODERATOR' })).deletedIfUnverified).toBe(false);
  });
});
