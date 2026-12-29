// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';
import { HttpException, UnauthorizedException } from '@nestjs/common';

import { RateLimitStore } from '../common/rate-limit/rate-limit.store';
import { AuthService } from './auth.service';

const EMAIL = 'ines@example.tn';
const GOOD = 'bon-mot-de-passe';
const user = {
  id: '7b0f2c4e-8f43-4d8a-9e0b-3c1a2b4d5e6f',
  email: EMAIL,
  passwordHash: 'empreinte',
  role: 'USER',
  suspendedAt: null,
};

describe('AuthService.login — échecs répétés sur un même compte', () => {
  let now: number;
  const users = {
    findByEmail: jest.fn(async (email: string): Promise<typeof user | null> =>
      email === EMAIL ? user : null,
    ),
    toProfile: jest.fn(() => ({ id: user.id })),
  };
  const passwords = {
    verify: jest.fn(async (_hash: string, password: string) => password === GOOD),
    verifyDummy: jest.fn(async () => false as const),
  };
  const refreshTokens = {
    issue: jest.fn(async () => ({ token: 'refresh', expiresAt: new Date(now) })),
  };
  const jwt = { signAsync: jest.fn(async () => 'access') };
  const config = { get: jest.fn(() => 900) };
  let service: AuthService;

  beforeEach(() => {
    jest.clearAllMocks();
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
    service = new AuthService(
      users as never,
      passwords as never,
      refreshTokens as never,
      jwt as never,
      config as never,
      new RateLimitStore(),
      { sendWelcome: jest.fn(async () => undefined) } as never,
    );
  });

  afterEach(() => jest.restoreAllMocks());

  const login = (password: string, email = EMAIL) => service.login({ email, password });

  /** Statut HTTP de l'erreur d'une connexion. */
  const statusOf = async (attempt: Promise<unknown>) => {
    const error = await attempt.then(
      () => null,
      (e: unknown) => e,
    );
    return error instanceof HttpException ? error.getStatus() : null;
  };

  it('après 10 échecs : 429, sans même vérifier le mot de passe', async () => {
    for (let i = 0; i < 10; i++) {
      await expect(login('mauvais')).rejects.toBeInstanceOf(UnauthorizedException);
    }
    passwords.verify.mockClear();

    const error = await login(GOOD).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(HttpException);
    expect((error as HttpException).getStatus()).toBe(429);
    expect((error as HttpException).message).toBe(
      'Trop d’essais pour ce compte. Réessaie dans 15 minutes.',
    );
    expect(passwords.verify).not.toHaveBeenCalled(); // pas de calcul argon2 inutile
  });

  it('même règle pour un email inconnu (ne révèle pas si le compte existe)', async () => {
    for (let i = 0; i < 10; i++) expect(await statusOf(login('x', 'inconnu@example.tn'))).toBe(401);
    expect(await statusOf(login('x', 'inconnu@example.tn'))).toBe(429);
    // Un autre compte n'est pas touché.
    await expect(login(GOOD)).resolves.toMatchObject({ tokens: { accessToken: 'access' } });
  });

  it('une connexion réussie remet le compteur à zéro', async () => {
    for (let i = 0; i < 9; i++) await login('mauvais').catch(() => undefined);
    await expect(login(GOOD)).resolves.toBeDefined();

    for (let i = 0; i < 10; i++) expect(await statusOf(login('mauvais'))).toBe(401);
    expect(await statusOf(login('mauvais'))).toBe(429);
  });

  it('le blocage dure 15 minutes', async () => {
    for (let i = 0; i < 10; i++) await login('mauvais').catch(() => undefined);
    expect(await statusOf(login(GOOD))).toBe(429);

    now += 15 * 60 * 1000;
    await expect(login(GOOD)).resolves.toBeDefined();
  });
});

describe('AuthService.register — email de confirmation', () => {
  it('envoie le lien de confirmation au nouveau compte', async () => {
    const created = { ...user, displayName: 'Passager', locale: 'fr' };
    const users = {
      findByEmail: jest.fn(async () => null),
      create: jest.fn(async () => created),
      toProfile: jest.fn(() => ({ id: user.id })),
    };
    const verification = { sendWelcome: jest.fn(async () => undefined) };
    const service = new AuthService(
      users as never,
      { hash: jest.fn(async () => 'empreinte') } as never,
      { issue: jest.fn(async () => ({ token: 'refresh', expiresAt: new Date() })) } as never,
      { signAsync: jest.fn(async () => 'access') } as never,
      { get: jest.fn(() => 900) } as never,
      new RateLimitStore(),
      verification as never,
    );

    await service.register({ email: EMAIL, password: GOOD, displayName: 'Passager', locale: 'fr' });
    expect(verification.sendWelcome).toHaveBeenCalledWith(created);
  });
});
