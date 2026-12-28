import { ServiceUnavailableException } from '@nestjs/common';

import { ConcurrencyLimiter, PasswordService } from './password.service';

describe('PasswordService', () => {
  const service = new PasswordService();

  it('produit une empreinte argon2id avec les paramètres OWASP', async () => {
    const passwordHash = await service.hash('motdepasse');
    expect(passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
    expect(passwordHash).not.toContain('motdepasse');
  });

  it('vérifie le bon mot de passe et refuse un mauvais', async () => {
    const passwordHash = await service.hash('motdepasse');
    await expect(service.verify(passwordHash, 'motdepasse')).resolves.toBe(true);
    await expect(service.verify(passwordHash, 'MotDePasse')).resolves.toBe(false);
  });

  it('refuse une empreinte corrompue sans lever d’erreur', async () => {
    await expect(service.verify('pas-une-empreinte', 'motdepasse')).resolves.toBe(false);
  });

  it('verifyDummy renvoie toujours false', async () => {
    await expect(service.verifyDummy('motdepasse')).resolves.toBe(false);
  });
});

describe('ConcurrencyLimiter (plafond des calculs argon2)', () => {
  /** Tâche qu'on termine à la main, et compteur des tâches en cours. */
  function harness(limiter: ConcurrencyLimiter) {
    let running = 0;
    let maxRunning = 0;
    const finishers: (() => void)[] = [];
    const run = () =>
      limiter.run(async () => {
        running++;
        maxRunning = Math.max(maxRunning, running);
        await new Promise<void>((resolve) => finishers.push(resolve));
        running--;
      });
    const flush = () => new Promise((resolve) => setImmediate(resolve));
    return { run, flush, finishers, stats: () => ({ running, maxRunning }) };
  }

  it('jamais plus de 4 calculs en même temps ; les suivants attendent leur tour', async () => {
    const h = harness(new ConcurrencyLimiter(4, 50));
    const all = Array.from({ length: 10 }, () => h.run());
    await h.flush();
    expect(h.stats().running).toBe(4);

    while (h.finishers.length > 0) {
      h.finishers.shift()!();
      await h.flush();
    }
    await Promise.all(all);
    expect(h.stats().maxRunning).toBe(4);
  });

  it('le passage de relais ne laisse pas un nouvel arrivant dépasser 4', async () => {
    const h = harness(new ConcurrencyLimiter(4, 50));
    const all = Array.from({ length: 5 }, () => h.run()); // 4 en cours, 1 en attente
    await h.flush();

    // Une tâche se termine et, dans le même tour, une nouvelle arrive : la place
    // libérée revient à celle qui attendait, la nouvelle se met dans la file.
    h.finishers.shift()!();
    all.push(h.run());
    await h.flush();
    expect(h.stats().running).toBe(4);

    while (h.finishers.length > 0) {
      h.finishers.shift()!();
      await h.flush();
    }
    await Promise.all(all);
    expect(h.stats().maxRunning).toBe(4);
  });

  it('file pleine (50 en attente) : « Serveur occupé » (503)', async () => {
    const h = harness(new ConcurrencyLimiter(4, 50));
    const accepted = Array.from({ length: 54 }, () => h.run());
    await h.flush();

    await expect(h.run()).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(h.run()).rejects.toThrow('Serveur occupé, réessaie.');

    while (h.finishers.length > 0) {
      h.finishers.shift()!();
      await h.flush();
    }
    await Promise.all(accepted);
  });

  it('une erreur dans un calcul libère quand même sa place', async () => {
    const limiter = new ConcurrencyLimiter(1, 50);
    await expect(limiter.run(async () => Promise.reject(new Error('argon2')))).rejects.toThrow(
      'argon2',
    );
    await expect(limiter.run(async () => 'ok')).resolves.toBe('ok');
  });
});
