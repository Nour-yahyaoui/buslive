// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { EMAIL_VERIFICATION_RULES, formatTunisDate } from '@buslive/shared';
import { jest } from '@jest/globals';
import { ConflictException, ServiceUnavailableException } from '@nestjs/common';

import { hashToken } from '../auth/refresh-token.service';
import { MemoryEmailSender } from '../email/memory-email-sender';
import { EmailVerificationService } from './email-verification.service';
import { verificationEmail, verificationPage } from './verification-content';

const DAY = 24 * 60 * 60 * 1000;
const now = new Date('2026-12-28T10:00:00.000Z');

describe('verificationEmail', () => {
  const link = 'https://buslive.tn/api/v1/auth/verify-email?token=abc';
  const deletionFrom = new Date('2027-01-27T10:00:00.000Z');

  it('français : lien, validité, conséquences, et nom échappé dans le HTML', () => {
    const email = verificationEmail('fr', {
      displayName: 'Ines <b>',
      link,
      kind: 'WELCOME',
      deletionFrom,
    });
    expect(email.subject).toMatch(/Confirme ton adresse/);
    expect(email.text).toContain(link);
    expect(email.text).toContain(`${EMAIL_VERIFICATION_RULES.linkValidityDays} jours`);
    expect(email.html).toContain(`href="${link}"`);
    expect(email.html).toContain('Ines &lt;b&gt;');
    expect(email.html).not.toContain('<b>');
  });

  it('rappel et annonce de la suppression : objets différents', () => {
    const input = { displayName: 'A', link, deletionFrom };
    expect(verificationEmail('fr', { ...input, kind: 'REMINDER' }).subject).toMatch(/^Rappel/);
    expect(verificationEmail('fr', { ...input, kind: 'DELETION_NOTICE' }).subject).toMatch(
      /ton compte sera supprimé/,
    );
    expect(verificationEmail('ar', { ...input, kind: 'DELETION_NOTICE' }).subject).toContain(
      'سيُحذف حسابك',
    );
  });

  it('aucune suppression prévue : aucune suppression annoncée (fr et ar)', () => {
    const input = { displayName: 'A', link, kind: 'REMINDER', deletionFrom: null } as const;
    const fr = verificationEmail('fr', input);
    expect(fr.text).not.toContain('supprimé');
    expect(fr.text).toContain('tes signalements comptent moins');
    expect(fr.text).toContain('Ignore cet email.');
    expect(verificationEmail('ar', input).text).not.toContain('حذف');
  });

  it('suppression prévue : la date (heure de Tunis) est annoncée (fr et ar)', () => {
    const input = { displayName: 'A', link, kind: 'REMINDER', deletionFrom } as const;
    expect(verificationEmail('fr', input).text).toContain(
      'ton compte sera supprimé à partir du 27/01/2027',
    );
    expect(verificationEmail('ar', input).text).toContain('سيُحذف حسابك ابتداءً من 27/01/2027');
  });

  it('arabe : texte de droite à gauche', () => {
    const email = verificationEmail('ar', {
      displayName: 'إيناس',
      link,
      kind: 'WELCOME',
      deletionFrom: null,
    });
    expect(email.subject).toContain('أكّد');
    expect(email.text).toContain(link);
    expect(email.html).toContain('dir="rtl"');
  });
});

describe('verificationPage', () => {
  it('confirmée ou lien invalide, en français et en arabe', () => {
    expect(verificationPage('fr', 'VERIFIED')).toContain('Adresse confirmée');
    expect(verificationPage('fr', 'INVALID')).toContain('n’est plus valable');
    expect(verificationPage('ar', 'VERIFIED')).toContain('dir="rtl"');
    // Pas de lien « ?lang=… » : il ferait perdre le jeton de l'adresse.
    expect(verificationPage('fr', 'VERIFIED')).not.toContain('?lang=');
  });
});

type TokenRow = { userId: string; tokenHash: string; expiresAt: Date };
type UserRow = {
  id: string;
  email: string;
  displayName: string;
  locale: 'fr' | 'ar';
  role: 'USER' | 'MODERATOR' | 'ADMIN';
  createdAt: Date;
  emailVerifiedAt: Date | null;
  verificationReminderSentAt: Date | null;
  deletionNoticeSentAt: Date | null;
};

describe('EmailVerificationService', () => {
  let tokens: TokenRow[];
  let users: UserRow[];
  let sender: MemoryEmailSender;
  let service: EmailVerificationService;

  const user = (overrides: Partial<UserRow> = {}): UserRow => ({
    id: 'u1',
    email: 'passager@example.tn',
    displayName: 'Passager',
    locale: 'fr',
    role: 'USER',
    createdAt: now,
    emailVerifiedAt: null,
    verificationReminderSentAt: null,
    deletionNoticeSentAt: null,
    ...overrides,
  });

  const prisma = {
    $transaction: jest.fn(async (operations: Promise<unknown>[]) => Promise.all(operations)),
    emailVerificationToken: {
      deleteMany: jest.fn(async ({ where }: { where: { userId: string } }) => {
        tokens = tokens.filter((token) => token.userId !== where.userId);
      }),
      create: jest.fn(async ({ data }: { data: TokenRow }) => {
        tokens.push(data);
      }),
      findUnique: jest.fn(async ({ where }: { where: { tokenHash: string } }) => {
        const token = tokens.find((row) => row.tokenHash === where.tokenHash);
        if (!token) return null;
        const owner = users.find((row) => row.id === token.userId);
        return { ...token, user: { id: owner?.id, locale: owner?.locale } };
      }),
    },
    user: {
      findUnique: jest.fn(
        async ({ where }: { where: { id: string } }) =>
          users.find((u) => u.id === where.id) ?? null,
      ),
      // Mise à jour conditionnelle : chaque critère est une égalité (id, champ encore NULL).
      updateMany: jest.fn(
        async ({ where, data }: { where: Partial<UserRow>; data: Partial<UserRow> }) => {
          const matches = (row: UserRow) =>
            Object.entries(where).every(([key, value]) => row[key as keyof UserRow] === value);
          const rows = users.filter(matches);
          for (const row of rows) Object.assign(row, data);
          return { count: rows.length };
        },
      ),
    },
  };
  /** DELETE_UNVERIFIED_ACCOUNTS ; les autres variables lues : PUBLIC_URL. */
  let deletionEnabled = false;
  const config = {
    get: jest.fn((key: string) =>
      key === 'DELETE_UNVERIFIED_ACCOUNTS' ? deletionEnabled : 'https://buslive.tn',
    ),
  };

  /** Jeton contenu dans le dernier email envoyé. */
  const lastToken = () => /token=([\w-]+)/.exec(sender.sent.at(-1)?.text ?? '')?.[1] ?? '';

  beforeEach(() => {
    jest.clearAllMocks();
    deletionEnabled = false;
    tokens = [];
    users = [user()];
    sender = new MemoryEmailSender();
    service = new EmailVerificationService(prisma as never, sender, config as never);
  });

  it('envoie un lien vers l’API publique ; seule l’empreinte du jeton est gardée', async () => {
    await service.send(user(), 'WELCOME', now);

    expect(sender.sent).toHaveLength(1);
    expect(sender.sent[0]?.to).toBe('passager@example.tn');
    expect(sender.sent[0]?.text).toContain('https://buslive.tn/api/v1/auth/verify-email?token=');
    const token = lastToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(tokens).toEqual([
      {
        userId: 'u1',
        tokenHash: hashToken(token),
        expiresAt: new Date(now.getTime() + EMAIL_VERIFICATION_RULES.linkValidityDays * DAY),
      },
    ]);
  });

  /** Service avec DELETE_UNVERIFIED_ACCOUNTS=true. */
  const withDeletion = (emailSender: { delivers: boolean } = sender) => {
    deletionEnabled = true;
    return new EmailVerificationService(prisma as never, emailSender as never, config as never);
  };
  const inDays = (days: number) => new Date(now.getTime() + days * DAY);

  it('suppression désactivée : l’email ne l’annonce pas, rien n’est noté', async () => {
    await service.send(user(), 'REMINDER', now);
    expect(sender.sent.at(-1)?.text).not.toContain('supprimé');
    expect(users[0]?.deletionNoticeSentAt).toBeNull();
  });

  it('suppression activée : l’email annonce la date, et l’annonce est notée une seule fois', async () => {
    const deletion = withDeletion();
    await deletion.send(users[0]!, 'WELCOME', now);
    expect(sender.sent.at(-1)?.text).toContain(
      `supprimé à partir du ${formatTunisDate(inDays(EMAIL_VERIFICATION_RULES.deleteAfterDays))}`,
    );
    expect(users[0]?.deletionNoticeSentAt).toEqual(now);

    // Le rappel, 3 jours plus tard, garde la première annonce (la date ne recule pas).
    await deletion.send({ ...users[0]! }, 'REMINDER', inDays(3));
    expect(sender.sent.at(-1)?.text).toContain(`à partir du ${formatTunisDate(inDays(30))}`);
    expect(users[0]?.deletionNoticeSentAt).toEqual(now);
  });

  it('ancien compte relancé sans annonce : supprimé au plus tôt 27 jours après l’annonce', async () => {
    users = [
      user({
        createdAt: new Date(now.getTime() - 200 * DAY),
        verificationReminderSentAt: new Date(now.getTime() - 197 * DAY),
      }),
    ];
    await withDeletion().send({ ...users[0]! }, 'DELETION_NOTICE', now);

    expect(sender.sent.at(-1)?.subject).toMatch(/ton compte sera supprimé/);
    expect(sender.sent.at(-1)?.text).toContain(`à partir du ${formatTunisDate(inDays(27))}`);
    expect(users[0]?.deletionNoticeSentAt).toEqual(now);
  });

  it('jamais d’annonce pour un modérateur, ni quand l’email ne part pas vraiment (console)', async () => {
    users = [user({ role: 'MODERATOR' })];
    await withDeletion().send(users[0]!, 'REMINDER', now);
    expect(sender.sent.at(-1)?.text).not.toContain('supprimé');
    expect(users[0]?.deletionNoticeSentAt).toBeNull();

    users = [user()];
    const consoleSender = { delivers: false, send: jest.fn(async () => undefined) };
    await withDeletion(consoleSender).send(users[0]!, 'REMINDER', now);
    expect(JSON.stringify(consoleSender.send.mock.calls)).not.toContain('supprimé');
    expect(users[0]?.deletionNoticeSentAt).toBeNull();
  });

  it('un email qui n’est pas parti ne compte pas comme annonce', async () => {
    sender.failing = true;
    await expect(withDeletion().send(users[0]!, 'REMINDER', now)).rejects.toThrow();
    expect(users[0]?.deletionNoticeSentAt).toBeNull();
  });

  it('un nouveau lien remplace l’ancien', async () => {
    await service.send(user(), 'WELCOME', now);
    const first = lastToken();
    await service.send(user(), 'REMINDER', now);

    expect(tokens).toHaveLength(1);
    expect((await service.verify(first, now)).outcome).toBe('INVALID');
    expect((await service.verify(lastToken(), now)).outcome).toBe('VERIFIED');
  });

  it('lien valable : adresse confirmée, puis le lien ne sert plus', async () => {
    await service.send(user(), 'WELCOME', now);
    const token = lastToken();

    expect(await service.verify(token, now)).toEqual({ outcome: 'VERIFIED', locale: 'fr' });
    expect(users[0]?.emailVerifiedAt).toEqual(now);
    expect(tokens).toEqual([]);
    expect((await service.verify(token, now)).outcome).toBe('INVALID');
  });

  it('lien expiré, inconnu ou mal formé : INVALID, rien n’est confirmé', async () => {
    await service.send(user(), 'WELCOME', now);
    const later = new Date(now.getTime() + EMAIL_VERIFICATION_RULES.linkValidityDays * DAY);

    expect((await service.verify(lastToken(), later)).outcome).toBe('INVALID');
    expect((await service.verify('a'.repeat(43), now)).outcome).toBe('INVALID');
    expect((await service.verify('', now)).outcome).toBe('INVALID');
    expect((await service.verify('pas un jeton', now)).outcome).toBe('INVALID');
    // Un jeton mal formé ne coûte même pas une requête.
    expect(prisma.emailVerificationToken.findUnique).toHaveBeenCalledTimes(2);
    expect(users[0]?.emailVerifiedAt).toBeNull();
  });

  it('inscription : un échec d’envoi est journalisé, sans faire échouer l’inscription', async () => {
    sender.failing = true;
    await expect(service.sendWelcome(user())).resolves.toBeUndefined();
  });

  it('renvoi : 409 si l’adresse est déjà confirmée, 503 si l’envoi échoue', async () => {
    await service.resend('u1');
    expect(sender.sent).toHaveLength(1);

    sender.failing = true;
    await expect(service.resend('u1')).rejects.toBeInstanceOf(ServiceUnavailableException);

    users[0] = { ...user(), emailVerifiedAt: now };
    await expect(service.resend('u1')).rejects.toBeInstanceOf(ConflictException);
  });
});
