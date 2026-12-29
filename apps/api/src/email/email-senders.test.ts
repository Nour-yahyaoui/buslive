// En mode ESM, « jest » s'importe explicitement (voir jest.base.cjs).
import { jest } from '@jest/globals';
import { Logger } from '@nestjs/common';

import { BrevoEmailSender } from './brevo-email-sender';
import type { EmailMessage } from './email-sender';
import { LogEmailSender } from './log-email-sender';
import { MemoryEmailSender } from './memory-email-sender';

const message: EmailMessage = {
  to: 'passager@example.tn',
  subject: 'Confirme ton adresse email',
  text: 'Ouvre ce lien : https://buslive.tn/api/v1/auth/verify-email?token=abc',
  html: '<p>Ouvre ce lien</p>',
};

describe('BrevoEmailSender', () => {
  const options = { apiKey: 'cle-de-test', from: 'no-reply@buslive.tn', fromName: 'BusLive' };

  it('envoie l’email par l’API transactionnelle de Brevo', async () => {
    const fetchFn = jest.fn(
      async (_url: string, _init: RequestInit) => new Response('{}', { status: 201 }),
    );
    await new BrevoEmailSender(options, fetchFn as unknown as typeof fetch).send(message);

    expect(fetchFn).toHaveBeenCalledTimes(1);
    const [url, init] = fetchFn.mock.calls[0] ?? [];
    expect(url).toBe('https://api.brevo.com/v3/smtp/email');
    expect(init?.method).toBe('POST');
    expect(init?.headers).toMatchObject({ 'api-key': 'cle-de-test' });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(String(init?.body))).toEqual({
      sender: { email: 'no-reply@buslive.tn', name: 'BusLive' },
      to: [{ email: 'passager@example.tn' }],
      subject: message.subject,
      textContent: message.text,
      htmlContent: message.html,
    });
  });

  it('un refus de Brevo est une erreur, sans le contenu de l’email dans le message', async () => {
    const fetchFn = jest.fn(async () => new Response('{"code":"unauthorized"}', { status: 401 }));
    const attempt = new BrevoEmailSender(options, fetchFn as unknown as typeof fetch).send(message);
    await expect(attempt).rejects.toThrow('HTTP 401');
    await expect(attempt).rejects.not.toThrow(/passager@example\.tn|token=/);
  });

  it('les emails partent vraiment', () => {
    expect(new BrevoEmailSender(options).delivers).toBe(true);
  });
});

describe('LogEmailSender', () => {
  afterEach(() => jest.restoreAllMocks());

  it('en développement : l’email complet (avec le lien) s’affiche dans la console', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await new LogEmailSender(true).send(message);
    const printed = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(printed).toContain('passager@example.tn');
    expect(printed).toContain('token=abc');
  });

  it('en production : ni destinataire ni lien dans les journaux', async () => {
    const log = jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    await new LogEmailSender(false).send(message);
    const printed = log.mock.calls.map((call) => String(call[0])).join('\n');
    expect(printed).toContain(message.subject);
    expect(printed).not.toContain('passager@example.tn');
    expect(printed).not.toContain('token=');
  });

  it('aucun email ne part vraiment', () => {
    expect(new LogEmailSender(true).delivers).toBe(false);
  });
});

describe('MemoryEmailSender', () => {
  it('garde les emails pour les tests, et peut simuler une panne', async () => {
    const sender = new MemoryEmailSender();
    await sender.send(message);
    expect(sender.sent).toEqual([message]);

    sender.failing = true;
    await expect(sender.send(message)).rejects.toThrow();
    expect(sender.sent).toHaveLength(1);

    sender.clear();
    expect(sender.sent).toEqual([]);
    expect(sender.failing).toBe(false);
  });
});
