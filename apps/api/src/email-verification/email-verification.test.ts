// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { EMAIL_VERIFICATION_RULES } from '@buslive/shared';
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

  it('français : lien, validité, conséquences, et nom échappé dans le HTML', () => {
    const email = verificationEmail('fr', {
      displayName: 'Ines <b>',
      link,
      reminder: false,
      deletion: true,
    });
    expect(email.subject).toMatch(/Confirme ton adresse/);
    expect(email.text).toContain(link);
    expect(email.text).toContain(`${EMAIL_VERIFICATION_RULES.linkValidityDays} jours`);
    expect(email.text).toContain(`${EMAIL_VERIFICATION_RULES.deleteAfterDays} jours`);
    expect(email.html).toContain(`href="${link}"`);
    expect(email.html).toContain('Ines &lt;b&gt;');
    expect(email.html).not.toContain('<b>');
  });

  it('rappel : objet différent', () => {
    expect(
      verificationEmail('fr', { displayName: 'A', link, reminder: true, deletion: false }).subject,
    ).toMatch(/^Rappel/);
  });

  it('suppression automatique désactivée : aucune suppression annoncée (fr et ar)', () => {
    const input = { displayName: 'A', link, reminder: true, deletion: false };
    const fr = verificationEmail('fr', input);
    expect(fr.text).not.toContain('supprimé');
    expect(fr.text).toContain('tes signalements comptent moins');
    expect(fr.text).toContain('Ignore cet email.');
    expect(verificationEmail('ar', input).text).not.toContain('حذف');
  });

  it('suppression automatique activée : suppression annoncée à 30 jours (fr et ar)', () => {
    const input = { displayName: 'A', link, reminder: true, deletion: true };
    expect(verificationEmail('fr', input).text).toContain(
      `supprimé ${EMAIL_VERIFICATION_RULES.deleteAfterDays} jours après sa création`,
    );
    expect(verificationEmail('ar', input).text).toContain('يُحذف حسابك');
  });

  it('arabe : texte de droite à gauche', () => {
    const email = verificationEmail('ar', {
      displayName: 'إيناس',
      link,
      reminder: false,
      deletion: false,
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
  emailVerifiedAt: Date | null;
};

describe('EmailVerificationService', () => {
  let tokens: TokenRow[];
  let users: UserRow[];
  let sender: MemoryEmailSender;
  let service: EmailVerificationService;

  const user = (): UserRow => ({
    id: 'u1',
    email: 'passager@example.tn',
    displayName: 'Passager',
    locale: 'fr',
    emailVerifiedAt: null,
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
      updateMany: jest.fn(
        async ({ where, data }: { where: { id: string }; data: { emailVerifiedAt: Date } }) => {
          const row = users.find((u) => u.id === where.id && u.emailVerifiedAt === null);
          if (row) row.emailVerifiedAt = data.emailVerifiedAt;
          return { count: row ? 1 : 0 };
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

  it('l’email annonce la suppression seulement si DELETE_UNVERIFIED_ACCOUNTS est activée', async () => {
    await service.send(user(), 'REMINDER', now);
    expect(sender.sent.at(-1)?.text).not.toContain('supprimé');

    deletionEnabled = true;
    const withDeletion = new EmailVerificationService(prisma as never, sender, config as never);
    await withDeletion.send(user(), 'REMINDER', now);
    expect(sender.sent.at(-1)?.text).toContain('ton compte sera supprimé');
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
