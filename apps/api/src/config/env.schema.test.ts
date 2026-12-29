import { readFileSync } from 'node:fs';
import path from 'node:path';

import { envSchema, estimatedEntropyBits, productionWarnings, validateEnv } from './env.schema';

const validEnv = {
  DATABASE_URL: 'postgresql://user:pass@localhost:5432/buslive?schema=public',
  JWT_ACCESS_SECRET: 'x'.repeat(32),
};

/**
 * Valeur de test au format de « openssl rand -hex 32 » (64 caractères
 * hexadécimaux). Elle ne sert nulle part ailleurs : ce n'est pas un secret.
 */
const HEX_SECRET = '553dfdfe0593c076e05870f4d43fccf3ea6b36a1d61e2c5cccd1423812e5a83e';

/** Configuration de production valide (secret assez imprévisible). */
const productionEnv = { ...validEnv, NODE_ENV: 'production', JWT_ACCESS_SECRET: HEX_SECRET };

describe('estimatedEntropyBits', () => {
  it('vaut 0 pour une chaîne vide ou un seul caractère répété', () => {
    expect(estimatedEntropyBits('')).toBe(0);
    expect(estimatedEntropyBits('a'.repeat(32))).toBe(0);
  });

  it('longueur × entropie de Shannon par caractère', () => {
    // Deux caractères équiprobables : 1 bit par caractère.
    expect(estimatedEntropyBits('ab'.repeat(16))).toBeCloseTo(32);
    // Seize caractères équiprobables : 4 bits par caractère.
    expect(estimatedEntropyBits('0123456789abcdef'.repeat(4))).toBeCloseTo(256);
  });

  it('openssl rand -hex 32 donne environ 250 bits', () => {
    const bits = estimatedEntropyBits(HEX_SECRET);
    expect(bits).toBeGreaterThan(220);
    expect(bits).toBeLessThanOrEqual(256);
  });
});

describe('validateEnv', () => {
  it('applique les valeurs par défaut', () => {
    const env = validateEnv(validEnv);
    expect(env.NODE_ENV).toBe('development');
    expect(env.PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual([]);
    expect(env.JWT_ACCESS_TTL_SECONDS).toBe(900);
    expect(env.REFRESH_TOKEN_TTL_DAYS).toBe(30);
  });

  it('convertit PORT en nombre et découpe CORS_ORIGINS', () => {
    const env = validateEnv({
      ...validEnv,
      PORT: '4000',
      CORS_ORIGINS: 'http://localhost:5173, http://localhost:8081',
    });
    expect(env.PORT).toBe(4000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:5173', 'http://localhost:8081']);
  });

  it('refuse une configuration sans DATABASE_URL', () => {
    expect(() => validateEnv({ JWT_ACCESS_SECRET: validEnv.JWT_ACCESS_SECRET })).toThrow(
      /DATABASE_URL/,
    );
  });

  it('refuse une URL qui n’est pas PostgreSQL', () => {
    expect(() => validateEnv({ ...validEnv, DATABASE_URL: 'mysql://localhost/buslive' })).toThrow(
      /PostgreSQL/,
    );
  });

  it('refuse un port invalide', () => {
    expect(() => validateEnv({ ...validEnv, PORT: 'abc' })).toThrow(/PORT/);
  });

  it('refuse un secret JWT trop court', () => {
    expect(() => validateEnv({ ...validEnv, JWT_ACCESS_SECRET: 'court' })).toThrow(
      /JWT_ACCESS_SECRET/,
    );
  });

  it('refuse le secret d’exemple en production', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        JWT_ACCESS_SECRET: 'change-moi-change-moi-change-moi-change-moi',
      }),
    ).toThrow(/valeur d’exemple/);
  });

  it('refuse en production un secret de 32 caractères mais prévisible (32 fois « a »)', () => {
    expect(() => validateEnv({ ...productionEnv, JWT_ACCESS_SECRET: 'a'.repeat(32) })).toThrow(
      'JWT_ACCESS_SECRET trop prévisible : génère-le avec « openssl rand -hex 32 ».',
    );
  });

  it('accepte en production un secret de 64 caractères hexadécimaux (openssl rand -hex 32)', () => {
    expect(validateEnv(productionEnv).JWT_ACCESS_SECRET).toBe(HEX_SECRET);
  });

  it('n’exige pas cette imprévisibilité en développement ni dans les tests', () => {
    expect(validateEnv({ ...validEnv, JWT_ACCESS_SECRET: 'a'.repeat(32) }).NODE_ENV).toBe(
      'development',
    );
    expect(
      validateEnv({ ...validEnv, NODE_ENV: 'test', JWT_ACCESS_SECRET: 'a'.repeat(32) }).NODE_ENV,
    ).toBe('test');
  });

  it('envoie les notifications dans la console par défaut (sans Firebase)', () => {
    expect(validateEnv(validEnv).PUSH_PROVIDER).toBe('log');
  });

  it('exige la clé Firebase avec PUSH_PROVIDER=fcm', () => {
    expect(() => validateEnv({ ...validEnv, PUSH_PROVIDER: 'fcm' })).toThrow(
      /GOOGLE_APPLICATION_CREDENTIALS/,
    );
    expect(
      validateEnv({
        ...validEnv,
        PUSH_PROVIDER: 'fcm',
        GOOGLE_APPLICATION_CREDENTIALS: './secrets/firebase-service-account.json',
      }).PUSH_PROVIDER,
    ).toBe('fcm');
  });

  it('refuse le mode « memory » (tests) en production', () => {
    expect(() => validateEnv({ ...productionEnv, PUSH_PROVIDER: 'memory' })).toThrow(
      /PUSH_PROVIDER/,
    );
  });

  it('refuse des origines non https en production', () => {
    expect(() =>
      validateEnv({ ...productionEnv, CORS_ORIGINS: 'http://admin.buslive.tn' }),
    ).toThrow(/https/);
  });

  it('emails : console par défaut, adresse publique locale', () => {
    const env = validateEnv(validEnv);
    expect(env.EMAIL_PROVIDER).toBe('log');
    expect(env.EMAIL_FROM_NAME).toBe('BusLive');
    expect(env.PUBLIC_URL).toBe('http://localhost:3000');
    // Sans « / » final : les liens s'écrivent `${PUBLIC_URL}/api/v1/…`.
    expect(validateEnv({ ...validEnv, PUBLIC_URL: 'https://buslive.tn/' }).PUBLIC_URL).toBe(
      'https://buslive.tn',
    );
  });

  it('exige la clé Brevo et l’expéditeur avec EMAIL_PROVIDER=brevo', () => {
    expect(() => validateEnv({ ...validEnv, EMAIL_PROVIDER: 'brevo' })).toThrow(/BREVO_API_KEY/);
    expect(() =>
      validateEnv({ ...validEnv, EMAIL_PROVIDER: 'brevo', BREVO_API_KEY: 'cle-de-test' }),
    ).toThrow(/EMAIL_FROM/);
    const env = validateEnv({
      ...validEnv,
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'cle-de-test',
      EMAIL_FROM: 'no-reply@buslive.tn',
    });
    expect(env.EMAIL_PROVIDER).toBe('brevo');
  });

  it('en production, les liens envoyés par email sont en https', () => {
    const brevo = {
      ...productionEnv,
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'cle-de-test',
      EMAIL_FROM: 'no-reply@buslive.tn',
    };
    expect(() => validateEnv(brevo)).toThrow(/PUBLIC_URL/);
    expect(validateEnv({ ...brevo, PUBLIC_URL: 'https://buslive.tn' }).PUBLIC_URL).toBe(
      'https://buslive.tn',
    );
  });

  it('refuse les emails « memory » (tests) en production', () => {
    expect(() => validateEnv({ ...productionEnv, EMAIL_PROVIDER: 'memory' })).toThrow(
      /EMAIL_PROVIDER/,
    );
  });

  it('suppression des comptes non confirmés : désactivée par défaut, même avec Brevo', () => {
    const brevo = {
      ...validEnv,
      EMAIL_PROVIDER: 'brevo',
      BREVO_API_KEY: 'cle-de-test',
      EMAIL_FROM: 'no-reply@buslive.tn',
    };
    expect(validateEnv(validEnv).DELETE_UNVERIFIED_ACCOUNTS).toBe(false);
    expect(validateEnv(brevo).DELETE_UNVERIFIED_ACCOUNTS).toBe(false);
    expect(
      validateEnv({ ...brevo, DELETE_UNVERIFIED_ACCOUNTS: 'true' }).DELETE_UNVERIFIED_ACCOUNTS,
    ).toBe(true);
    expect(() => validateEnv({ ...validEnv, DELETE_UNVERIFIED_ACCOUNTS: 'oui' })).toThrow(
      /DELETE_UNVERIFIED_ACCOUNTS/,
    );
  });

  it('avertit des réglages déconseillés en production', () => {
    const env = validateEnv({ ...productionEnv, CORS_ORIGINS: 'https://buslive.tn' });
    expect(productionWarnings(env)).toHaveLength(5);
    expect(productionWarnings(env).join(' ')).toMatch(/EMAIL_PROVIDER/);
    expect(
      productionWarnings({
        ...env,
        PUSH_PROVIDER: 'fcm',
        EMAIL_PROVIDER: 'brevo',
        TRUST_PROXY: 1,
        LOG_FORMAT: 'json',
        CONTACT_EMAIL: 'contact@buslive.tn',
      }),
    ).toEqual([]);
    expect(productionWarnings(validateEnv(validEnv))).toEqual([]);
  });
});

/** Variables (KEY=valeur) d'un fichier .env, lignes commentées « # KEY=… » comprises si demandé. */
function readEnvFile(relativePath: string, withCommented = false): Record<string, string> {
  const pattern = withCommented ? /^#?\s*([A-Z][A-Z0-9_]*)=(.*)$/ : /^([A-Z][A-Z0-9_]*)=(.*)$/;
  return Object.fromEntries(
    readFileSync(path.join(process.cwd(), relativePath), 'utf8')
      .split('\n')
      .map((line) => pattern.exec(line.trim()))
      .filter((match) => match !== null)
      .map((match) => [match[1], match[2]]),
  );
}

describe('deploy/.env.production.example', () => {
  const production = readEnvFile('../../deploy/.env.production.example');
  /** Variables lues par Docker Compose (docker-compose.prod.yml), pas par l'API. */
  const COMPOSE_ONLY = [
    'DOMAIN',
    'POSTGRES_USER',
    'POSTGRES_PASSWORD',
    'POSTGRES_DB',
    'BACKUP_AGE_RECIPIENT',
  ];

  it('contient toutes les variables de apps/api/.env.example, et rien d’inconnu', () => {
    const api = Object.keys(readEnvFile('.env.example', true));
    expect(api.filter((key) => !(key in production))).toEqual([]);
    const known = [...Object.keys(envSchema.shape), ...COMPOSE_ONLY];
    expect(Object.keys(production).filter((key) => !known.includes(key))).toEqual([]);
  });

  it('valeurs factices : l’API refuse de démarrer tant que le secret JWT n’est pas remplacé', () => {
    expect(() => validateEnv(production)).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('une fois les secrets remplacés : configuration de production complète, sans avertissement', () => {
    const env = validateEnv({ ...production, JWT_ACCESS_SECRET: HEX_SECRET });
    expect(env.NODE_ENV).toBe('production');
    expect(env.DELETE_UNVERIFIED_ACCOUNTS).toBe(false);
    expect(productionWarnings(env)).toEqual([]);
  });
});
