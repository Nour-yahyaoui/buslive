// Sécurité et vie privée : contrôle d'accès de TOUTES les routes, limites,
// en-têtes, suppression de compte, durées de conservation, pages légales.
import { formatTunisDate, type LocalityOption } from '@buslive/shared';
import { ConfigService } from '@nestjs/config';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import request from 'supertest';

import { seed } from '../prisma/seed/seed';
import { AccountService } from '../src/account/account.service';
import { UnverifiedAccountsService } from '../src/account/unverified-accounts.service';
import { EMAIL_SENDER } from '../src/email/email-sender';
import type { MemoryEmailSender } from '../src/email/memory-email-sender';
import { EmailVerificationService } from '../src/email-verification/email-verification.service';
import { RetentionService } from '../src/privacy/retention.service';
import { createTestApp, registerUser, resetDatabase, type TestApp } from './utils';

const PASSWORD = 'un-mot-de-passe-solide';
const UUID = '7b0f2c4e-8f43-4d8a-9e0b-3c1a2b4d5e6f';
const TOKEN = 'A'.repeat(32);
const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Routes PUBLIQUES voulues (« MÉTHODE chemin »). Toute autre route doit
 * refuser une requête sans jeton (401). Ajouter une route publique = l'ajouter
 * ici, en connaissance de cause.
 */
const PUBLIC_ROUTES = new Set([
  'GET /api/v1/health',
  'GET /api/v1/health/ready',
  'POST /api/v1/auth/register',
  'POST /api/v1/auth/login',
  'POST /api/v1/auth/refresh',
  'POST /api/v1/auth/logout',
  'POST /api/v1/auth/web/login',
  'POST /api/v1/auth/web/refresh',
  'GET /api/v1/governorates',
  'GET /api/v1/localities',
  'GET /api/v1/lines',
  'GET /api/v1/lines/{id}',
  'GET /api/v1/lines/{id}/reports',
  'GET /api/v1/lines/{id}/stats',
  'GET /api/v1/stops/nearby',
  'GET /api/v1/stops/{id}',
  'GET /api/v1/stops/{id}/departures',
  'GET /api/v1/live/lines/{id}/vehicles',
  'GET /api/v1/louage/stations/nearby',
  'GET /api/v1/trips/{token}',
]);

describe('Sécurité et vie privée (e2e)', () => {
  let testApp: TestApp;
  const http = () => request(testApp.app.getHttpServer());

  beforeAll(async () => {
    testApp = await createTestApp();
    await resetDatabase(testApp.prisma);
    await seed(testApp.prisma, { demo: true });
  });

  afterAll(async () => {
    await testApp.app.close();
  });

  describe('contrôle d’accès', () => {
    it('chaque route est soit publique par choix, soit protégée (401 sans jeton)', async () => {
      const document = SwaggerModule.createDocument(testApp.app, new DocumentBuilder().build());
      const routes = Object.entries(document.paths).flatMap(([path, operations]) =>
        Object.keys(operations)
          .filter((method) => ['get', 'post', 'put', 'patch', 'delete'].includes(method))
          .map((method) => ({ method, path })),
      );
      expect(routes.length).toBeGreaterThan(60);

      const unexpected: string[] = [];
      for (const { method, path } of routes) {
        const key = `${method.toUpperCase()} ${path}`;
        const url = path
          .replace('{token}', TOKEN)
          .replace(/\{code\}/g, 'TN-53')
          .replace(/\{[^}]+\}/g, UUID);
        const response = await (http() as unknown as Record<string, (url: string) => request.Test>)[
          method
        ]!(url).set('Origin', 'http://localhost:5173');
        const isPublic = PUBLIC_ROUTES.has(key);
        // 401 posé par le garde d'authentification (et non par la route elle-même,
        // comme /auth/web/refresh sans cookie).
        const blockedByGuard =
          response.status === 401 && response.body?.message === 'Authentification requise.';
        if (isPublic && blockedByGuard) unexpected.push(`${key} : bloquée alors que publique`);
        if (!isPublic && !blockedByGuard) {
          unexpected.push(`${key} : ${response.status} sans jeton (non protégée ?)`);
        }
      }
      expect(unexpected).toEqual([]);
    });
  });

  describe('protections HTTP', () => {
    it('refuse un corps trop gros (413)', async () => {
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'x@example.tn', password: 'p'.repeat(200 * 1024) })
        .expect(413);
    });

    it('limite les écritures par utilisateur : 6 enregistrements de téléphone, le 6e répond 429', async () => {
      const first = await registerUser(testApp, 'telephone-1@example.tn');
      const second = await registerUser(testApp, 'telephone-2@example.tn');
      const registerDevice = (token: string, i: number) =>
        http()
          .post('/api/v1/me/push-devices')
          .set('Authorization', `Bearer ${token}`)
          .send({ token: `jeton-limite-${i}`, platform: 'ANDROID' });

      for (let i = 0; i < 5; i++) await registerDevice(first, i).expect(204);
      const blocked = await registerDevice(first, 5).expect(429);
      expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
      // Même adresse IP, autre compte : compteur séparé (opérateurs mobiles, CGNAT).
      await registerDevice(second, 6).expect(204);
    });

    it('envoie les en-têtes de sécurité', async () => {
      const response = await http().get('/api/v1/health').expect(200);
      expect(response.headers['strict-transport-security']).toContain('max-age=');
      expect(response.headers['x-content-type-options']).toBe('nosniff');
      expect(response.headers['x-powered-by']).toBeUndefined();
    });
  });

  describe('suppression de compte', () => {
    it('anonymise les signalements, annule les covoiturages, puis le compte n’existe plus', async () => {
      const tokenA = await registerUser(testApp, 'parti@example.tn');
      const tokenB = await registerUser(testApp, 'passager@example.tn');
      const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
      for (const [token, phone] of [
        [tokenA, '22 444 555'],
        [tokenB, '22 666 777'],
      ] as const) {
        await http().patch('/api/v1/me').set(auth(token)).send({ phone }).expect(200);
      }

      const line = await testApp.prisma.line.findFirstOrThrow({
        where: { code: '10' },
        include: { directions: true },
      });
      const report = await http()
        .post('/api/v1/reports')
        .set(auth(tokenA))
        .send({ type: 'FULL', lineId: line.id, directionId: line.directions[0]!.id })
        .expect(201);
      const localities = (await http().get('/api/v1/localities').expect(200))
        .body as LocalityOption[];
      const offer = await http()
        .post('/api/v1/rides')
        .set(auth(tokenA))
        .send({
          fromLocalityId: localities.find((l) => l.code === 'mahdia')!.id,
          toLocalityId: localities.find((l) => l.code === 'sousse')!.id,
          departureAt: new Date(Date.now() + 2 * 3600_000).toISOString(),
          seats: 2,
          priceMillimes: 3000,
        })
        .expect(201);
      await http()
        .post(`/api/v1/rides/${offer.body.id}/requests`)
        .set(auth(tokenB))
        .send({ seats: 1 })
        .expect(201);

      await http().delete('/api/v1/me').set(auth(tokenA)).send({ password: 'faux' }).expect(403);
      await http().delete('/api/v1/me').set(auth(tokenA)).send({ password: PASSWORD }).expect(204);

      expect(
        await testApp.prisma.user.findUnique({ where: { email: 'parti@example.tn' } }),
      ).toBeNull();
      const kept = await testApp.prisma.report.findUniqueOrThrow({ where: { id: report.body.id } });
      expect(kept.userId).toBeNull();
      // Le trajet a été annulé AVANT la suppression : le passager a été prévenu.
      const passenger = await testApp.prisma.user.findUniqueOrThrow({
        where: { email: 'passager@example.tn' },
      });
      expect(
        await testApp.prisma.notification.count({
          where: { userId: passenger.id, type: 'RIDE_CANCELLED' },
        }),
      ).toBe(1);
      await http()
        .post('/api/v1/auth/login')
        .send({ email: 'parti@example.tn', password: PASSWORD })
        .expect(401);
      // Le signalement reste lisible, sans auteur.
      const list = await http().get(`/api/v1/lines/${line.id}/reports`).expect(200);
      expect(list.body.map((r: { id: string }) => r.id)).toContain(report.body.id);
    });

    it('refuse de supprimer un compte de modération (journal complet)', async () => {
      await registerUser(testApp, 'modo@example.tn');
      await testApp.prisma.user.update({
        where: { email: 'modo@example.tn' },
        data: { role: 'MODERATOR' },
      });
      const login = await http()
        .post('/api/v1/auth/login')
        .send({ email: 'modo@example.tn', password: PASSWORD })
        .expect(200);
      await http()
        .delete('/api/v1/me')
        .set('Authorization', `Bearer ${login.body.tokens.accessToken}`)
        .send({ password: PASSWORD })
        .expect(409);
    });
  });

  describe('durées de conservation', () => {
    it('efface les vieilles positions, sessions, signalements et passages', async () => {
      const user = await testApp.prisma.user.findUniqueOrThrow({
        where: { email: 'passager@example.tn' },
      });
      const line = await testApp.prisma.line.findFirstOrThrow({
        where: { code: '10' },
        include: { directions: { include: { stops: true } } },
      });
      const direction = line.directions[0]!;
      const now = new Date();
      const ago = (days: number) => new Date(now.getTime() - days * DAY_MS);

      const recentEnded = await testApp.prisma.liveSession.create({
        data: {
          userId: user.id,
          lineId: line.id,
          directionId: direction.id,
          status: 'ENDED',
          endReason: 'USER',
          startedAt: ago(10),
          endedAt: ago(10),
          lastLatitude: 35.5,
          lastLongitude: 11.05,
        },
      });
      const oldSession = await testApp.prisma.liveSession.create({
        data: {
          userId: user.id,
          lineId: line.id,
          directionId: direction.id,
          status: 'ENDED',
          startedAt: ago(100),
          endedAt: ago(100),
        },
      });
      const oldReport = await testApp.prisma.report.create({
        data: {
          userId: user.id,
          type: 'FULL',
          lineId: line.id,
          directionId: direction.id,
          confirmWeight: 1,
          expiresAt: ago(399),
          status: 'EXPIRED',
          createdAt: ago(400),
        },
      });
      await testApp.prisma.stopPassageObservation.create({
        data: {
          lineId: line.id,
          directionId: direction.id,
          stopId: direction.stops[0]!.stopId,
          observedAt: ago(500),
        },
      });

      const report = await testApp.app.get(RetentionService).purge(now);
      expect(report.livePositionsCleared).toBeGreaterThanOrEqual(1);
      expect(report.observations).toBe(1);

      const cleared = await testApp.prisma.liveSession.findUniqueOrThrow({
        where: { id: recentEnded.id },
      });
      expect(cleared).toMatchObject({ lastLatitude: null, lastLongitude: null });
      expect(
        await testApp.prisma.liveSession.findUnique({ where: { id: oldSession.id } }),
      ).toBeNull();
      expect(await testApp.prisma.report.findUnique({ where: { id: oldReport.id } })).toBeNull();
    });
  });

  describe('comptes dont l’adresse email n’est pas confirmée', () => {
    it('rappel après 3 jours ; suppression seulement si activée, et 27 jours après un email qui l’annonce', async () => {
      const DAY = 24 * 60 * 60 * 1000;
      const now = new Date();
      const ago = (days: number) => new Date(now.getTime() - days * DAY);
      const inDays = (days: number) => new Date(now.getTime() + days * DAY);
      const emails = testApp.app.get<MemoryEmailSender>(EMAIL_SENDER);
      const set = (email: string, data: object) =>
        testApp.prisma.user.update({ where: { email }, data });

      for (const email of [
        'nc-recent',
        'nc-relance',
        'nc-ancien',
        'nc-rappel-tardif',
        'nc-moderateur',
      ]) {
        await registerUser(testApp, `${email}@example.tn`, { verified: false });
      }
      await registerUser(testApp, 'nc-confirme@example.tn');
      await set('nc-relance@example.tn', { createdAt: ago(4) });
      // Suppression restée désactivée plusieurs mois : relancé il y a longtemps,
      // par un rappel qui ne parlait pas de suppression.
      await set('nc-ancien@example.tn', {
        createdAt: ago(200),
        verificationReminderSentAt: ago(197),
      });
      await set('nc-rappel-tardif@example.tn', {
        createdAt: ago(35),
        verificationReminderSentAt: ago(10),
      });
      await set('nc-confirme@example.tn', { createdAt: ago(40) });
      await set('nc-moderateur@example.tn', {
        createdAt: ago(40),
        verificationReminderSentAt: ago(37),
        role: 'MODERATOR',
      });
      emails.clear();

      const remaining = async () =>
        (
          await testApp.prisma.user.findMany({
            where: { email: { startsWith: 'nc-' } },
            select: { email: true },
            orderBy: { email: 'asc' },
          })
        ).map((user) => user.email);
      const everyone = [
        'nc-ancien@example.tn',
        'nc-confirme@example.tn',
        'nc-moderateur@example.tn',
        'nc-rappel-tardif@example.tn',
        'nc-recent@example.tn',
        'nc-relance@example.tn',
      ];

      // 1. Configuration par défaut (DELETE_UNVERIFIED_ACCOUNTS absente) : le rappel
      //    part, sans parler de suppression, et aucun compte n'est supprimé.
      const job = testApp.app.get(UnverifiedAccountsService);
      expect(await job.run(now)).toEqual({ reminded: 1, notified: 0, deleted: 0, skipped: false });
      expect(emails.sent.map((email) => email.to)).toEqual(['nc-relance@example.tn']);
      expect(emails.sent[0]?.subject).toMatch(/^Rappel/);
      expect(emails.sent[0]?.text).not.toContain('supprimé');
      expect(await remaining()).toEqual(everyone);
      emails.clear();

      // 2. Suppression activée (DELETE_UNVERIFIED_ACCOUNTS=true) : au premier passage,
      //    les comptes déjà relancés reçoivent l'email qui annonce la suppression,
      //    et AUCUN n'est supprimé, même celui de 200 jours.
      const config = testApp.app.get(ConfigService);
      const enabled = {
        get: (key: string) => (key === 'DELETE_UNVERIFIED_ACCOUNTS' ? true : config.get(key)),
      } as never;
      const jobWithDeletion = new UnverifiedAccountsService(
        testApp.prisma,
        new EmailVerificationService(testApp.prisma, emails, enabled),
        testApp.app.get(AccountService),
        enabled,
      );
      expect(await jobWithDeletion.run(now)).toEqual({
        reminded: 0,
        notified: 3,
        deleted: 0,
        skipped: false,
      });
      expect(emails.sent.map((email) => email.to).sort()).toEqual([
        'nc-ancien@example.tn',
        'nc-rappel-tardif@example.tn',
        'nc-relance@example.tn',
      ]);
      const notice = emails.sent.find((email) => email.to === 'nc-ancien@example.tn');
      expect(notice?.subject).toMatch(/ton compte sera supprimé/);
      expect(notice?.text).toContain(`supprimé à partir du ${formatTunisDate(inDays(27))}`);
      expect(await remaining()).toEqual(everyone);

      // Le lendemain : ni nouvelle annonce, ni suppression.
      emails.clear();
      expect(await jobWithDeletion.run(inDays(1))).toEqual({
        reminded: 0,
        notified: 0,
        deleted: 0,
        skipped: false,
      });
      expect(emails.sent).toEqual([]);

      // 3. 28 jours plus tard : les trois comptes prévenus sont supprimés. Le compte
      //    récent reçoit son rappel (qui annonce la suppression) ; le modérateur et
      //    le compte confirmé ne sont jamais touchés.
      expect(await jobWithDeletion.run(inDays(28))).toEqual({
        reminded: 1,
        notified: 0,
        deleted: 3,
        skipped: false,
      });
      expect(await remaining()).toEqual([
        'nc-confirme@example.tn',
        'nc-moderateur@example.tn',
        'nc-recent@example.tn',
      ]);
      const recent = () =>
        testApp.prisma.user.findUniqueOrThrow({ where: { email: 'nc-recent@example.tn' } });
      expect((await recent()).deletionNoticeSentAt).toEqual(inDays(28));

      // 4. Suppression désactivée de nouveau : l'annonce est retirée. Si elle est
      //    réactivée plus tard, le compte sera prévenu à nouveau avant toute suppression.
      expect(await job.run(inDays(29))).toMatchObject({ reminded: 0, deleted: 0 });
      expect((await recent()).deletionNoticeSentAt).toBeNull();
    });
  });

  describe('pages légales', () => {
    it('politique de confidentialité en français et en arabe, avec les vraies durées', async () => {
      const fr = await http().get('/legal/privacy').expect(200);
      expect(fr.headers['content-type']).toContain('text/html');
      expect(fr.text).toContain('Politique de confidentialité');
      expect(fr.text).toContain('7 jours');
      // Emails envoyés par Brevo ; suppression des comptes non confirmés désactivée
      // par défaut : la page n'en parle pas (les deux cas : legal-pages.test.ts).
      expect(fr.text).toContain('Brevo');
      expect(fr.text).not.toContain('jamais confirmé est supprimé');
      const ar = await http().get('/legal/privacy').set('Accept-Language', 'ar-TN').expect(200);
      expect(ar.text).toContain('dir="rtl"');
      const deletion = await http().get('/legal/account-deletion?lang=fr').expect(200);
      expect(deletion.text).toContain('Supprimer mon compte');
    });
  });
});
