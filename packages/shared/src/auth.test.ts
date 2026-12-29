import {
  EMAIL_VERIFICATION_RULES,
  EmailSchema,
  LoginSchema,
  RegisterSchema,
  REPLACEMENT_CHARACTER,
  unverifiedAccountCutoffs,
} from './auth';
import { RETENTION_RULES } from './privacy';

describe('EmailSchema', () => {
  it('nettoie les espaces et met en minuscules avant de valider', () => {
    expect(EmailSchema.parse('  Ines@Example.TN ')).toBe('ines@example.tn');
  });

  it('refuse un email invalide', () => {
    expect(EmailSchema.safeParse('ines@').success).toBe(false);
  });
});

describe('RegisterSchema', () => {
  const valid = { email: 'ines@example.tn', password: 'motdepasse', displayName: 'Inès' };

  it('accepte une inscription valide et choisit le français par défaut', () => {
    expect(RegisterSchema.parse(valid).locale).toBe('fr');
  });

  it('refuse un mot de passe trop court', () => {
    expect(RegisterSchema.safeParse({ ...valid, password: 'court' }).success).toBe(false);
  });

  it('refuse un mot de passe de plus de 128 caractères', () => {
    expect(RegisterSchema.safeParse({ ...valid, password: 'a'.repeat(129) }).success).toBe(false);
  });

  it('accepte un nom en arabe', () => {
    expect(RegisterSchema.safeParse({ ...valid, displayName: 'أميرة' }).success).toBe(true);
  });

  it('refuse un nom contenant un caractère mal encodé (U+FFFD)', () => {
    const garbled = `D${REPLACEMENT_CHARACTER}mo`;
    expect(RegisterSchema.safeParse({ ...valid, displayName: garbled }).success).toBe(false);
  });

  it('ignore un champ « role » envoyé par le client', () => {
    const parsed = RegisterSchema.parse({ ...valid, role: 'ADMIN' });
    expect(parsed).not.toHaveProperty('role');
  });
});

describe('LoginSchema', () => {
  it('n’impose pas la longueur minimale (anciens mots de passe)', () => {
    expect(LoginSchema.safeParse({ email: 'a@b.tn', password: 'x' }).success).toBe(true);
  });
});

describe('unverifiedAccountCutoffs', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const now = new Date('2026-12-28T10:00:00.000Z');

  it('rappel après 3 jours, suppression après 30 jours (et 27 jours après le rappel)', () => {
    const cutoffs = unverifiedAccountCutoffs(now);
    expect(now.getTime() - cutoffs.remindCreatedBefore.getTime()).toBe(3 * DAY);
    expect(now.getTime() - cutoffs.deleteCreatedBefore.getTime()).toBe(30 * DAY);
    expect(now.getTime() - cutoffs.deleteRemindedBefore.getTime()).toBe(27 * DAY);
  });

  it('la politique de confidentialité affiche la même durée', () => {
    expect(RETENTION_RULES.unverifiedAccountDays).toBe(EMAIL_VERIFICATION_RULES.deleteAfterDays);
  });
});
