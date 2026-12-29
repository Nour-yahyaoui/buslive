import { hasMinRole, TunisianPhoneSchema, UserProfileSchema } from './user';

describe('hasMinRole', () => {
  it('respecte la hiérarchie USER < MODERATOR < ADMIN', () => {
    expect(hasMinRole('ADMIN', 'MODERATOR')).toBe(true);
    expect(hasMinRole('MODERATOR', 'MODERATOR')).toBe(true);
    expect(hasMinRole('USER', 'MODERATOR')).toBe(false);
  });
});

describe('TunisianPhoneSchema', () => {
  it.each([
    ['22 123 456', '+21622123456'],
    ['0021698765432', '+21698765432'],
    ['+216 55-123-456', '+21655123456'],
    ['71.123.456', '+21671123456'],
  ])('normalise « %s » en %s', (input, expected) => {
    expect(TunisianPhoneSchema.parse(input)).toBe(expected);
  });

  it.each(['1234567', '+33612345678', '+21612345678', '221234567'])('refuse « %s »', (input) => {
    expect(TunisianPhoneSchema.safeParse(input).success).toBe(false);
  });
});

describe('UserProfileSchema', () => {
  const profile = {
    id: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
    email: 'passager@example.tn',
    displayName: 'Passager',
    role: 'USER',
    locale: 'fr',
    phone: null,
    notifyReportOutcome: true,
    createdAt: '2026-12-28T10:00:00.000Z',
  };

  it('lit l’état de confirmation de l’adresse email', () => {
    expect(UserProfileSchema.parse({ ...profile, emailVerified: false }).emailVerified).toBe(false);
  });

  it('un profil gardé en cache avant la confirmation des emails reste lisible', () => {
    // Considéré confirmé jusqu'au prochain rafraîchissement (pas de faux bandeau).
    expect(UserProfileSchema.parse(profile).emailVerified).toBe(true);
  });

  it('suppression automatique : annoncée seulement si l’API donne une date (absent = non)', () => {
    const unverified = { ...profile, emailVerified: false };
    expect(UserProfileSchema.parse(unverified).deletionFrom).toBeNull();
    // Profil gardé en cache avec l'ancien champ : ignoré, rien n'est annoncé.
    expect(
      UserProfileSchema.parse({ ...unverified, deletedIfUnverified: true }).deletionFrom,
    ).toBeNull();
    const deletionFrom = '2027-01-27T10:00:00.000Z';
    expect(UserProfileSchema.parse({ ...unverified, deletionFrom }).deletionFrom).toBe(
      deletionFrom,
    );
  });
});
