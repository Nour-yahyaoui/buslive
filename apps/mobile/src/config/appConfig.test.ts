import type { ConfigContext } from 'expo/config';

import appConfig, {
  assertReleaseConfig,
  isProductionEasBuild,
  releaseConfigProblems,
  type BuildEnv,
} from '../../app.config';

/** Build de production sur EAS, correctement configuré. */
const GOOD_RELEASE: BuildEnv = {
  EAS_BUILD: 'true',
  EAS_BUILD_PROFILE: 'production',
  GOOGLE_MAPS_API_KEY: 'cle-de-test',
  GOOGLE_SERVICES_JSON: '/home/expo/workingdir/google-services.json',
  EXPO_PUBLIC_API_URL: 'https://buslive.exemple.tn/api/v1',
};

describe('isProductionEasBuild', () => {
  it('seulement pour le profil production, sur la machine de build EAS', () => {
    expect(isProductionEasBuild(GOOD_RELEASE)).toBe(true);
    expect(isProductionEasBuild({ ...GOOD_RELEASE, EAS_BUILD: '1' })).toBe(true);
    // « eas build » lit la configuration sur le PC : pas encore de variables « secret ».
    expect(isProductionEasBuild({ ...GOOD_RELEASE, EAS_BUILD: undefined })).toBe(false);
    expect(isProductionEasBuild({ ...GOOD_RELEASE, EAS_BUILD_PROFILE: 'development' })).toBe(false);
    expect(isProductionEasBuild({ ...GOOD_RELEASE, EAS_BUILD_PROFILE: 'preview' })).toBe(false);
    expect(isProductionEasBuild({})).toBe(false);
  });
});

describe('releaseConfigProblems', () => {
  it('aucun problème pour une configuration complète (barre finale acceptée)', () => {
    expect(releaseConfigProblems(GOOD_RELEASE)).toEqual([]);
    expect(
      releaseConfigProblems({
        ...GOOD_RELEASE,
        EXPO_PUBLIC_API_URL: 'https://buslive.exemple.tn/api/v1/',
      }),
    ).toEqual([]);
  });

  it('signale chaque variable manquante ou vide, toutes à la fois', () => {
    const problems = releaseConfigProblems({
      ...GOOD_RELEASE,
      GOOGLE_MAPS_API_KEY: undefined,
      GOOGLE_SERVICES_JSON: '  ',
      EXPO_PUBLIC_API_URL: '',
    });
    expect(problems).toHaveLength(3);
    expect(problems[0]).toMatch(/^GOOGLE_MAPS_API_KEY manquante/);
    expect(problems[1]).toMatch(/^GOOGLE_SERVICES_JSON manquante/);
    expect(problems[2]).toMatch(/^EXPO_PUBLIC_API_URL manquante/);
  });

  it('refuse une adresse en http (bloquée par Android en version publiée)', () => {
    const problems = releaseConfigProblems({
      ...GOOD_RELEASE,
      EXPO_PUBLIC_API_URL: 'http://192.168.1.10:3000/api/v1',
    });
    expect(problems).toEqual([expect.stringMatching(/https:\/\//)]);
  });

  it('refuse une adresse sans /api/v1 ou invalide', () => {
    expect(
      releaseConfigProblems({ ...GOOD_RELEASE, EXPO_PUBLIC_API_URL: 'https://buslive.exemple.tn' }),
    ).toEqual([expect.stringMatching(/finir par \/api\/v1/)]);
    expect(releaseConfigProblems({ ...GOOD_RELEASE, EXPO_PUBLIC_API_URL: 'buslive' })).toEqual([
      expect.stringMatching(/^EXPO_PUBLIC_API_URL invalide/),
    ]);
  });
});

describe('assertReleaseConfig', () => {
  it('arrête un build de production incomplet avec la liste des problèmes', () => {
    expect(() => assertReleaseConfig({ ...GOOD_RELEASE, GOOGLE_MAPS_API_KEY: '' })).toThrow(
      /Build de production refusé[\s\S]*- GOOGLE_MAPS_API_KEY manquante/,
    );
  });

  it('laisse passer les autres builds, même sans aucune variable', () => {
    const warn = jest.fn();
    expect(() => assertReleaseConfig({}, warn)).not.toThrow();
    expect(() =>
      assertReleaseConfig({ EAS_BUILD: 'true', EAS_BUILD_PROFILE: 'development' }, warn),
    ).not.toThrow();
    expect(() => assertReleaseConfig(GOOD_RELEASE, warn)).not.toThrow();
  });
});

describe('assertReleaseConfig : clé Google Maps des builds EAS', () => {
  // Sans clé, Google Maps fait planter l'app native à l'ouverture de la carte
  // (seul Expo Go a sa propre clé).
  const onEas = (profile: string, key?: string): BuildEnv => ({
    EAS_BUILD: 'true',
    EAS_BUILD_PROFILE: profile,
    GOOGLE_MAPS_API_KEY: key,
  });

  it('refuse un build preview sans clé', () => {
    expect(() => assertReleaseConfig(onEas('preview'), jest.fn())).toThrow(
      /Build « preview » refusé[\s\S]*GOOGLE_MAPS_API_KEY manquante/,
    );
    expect(() => assertReleaseConfig(onEas('preview', '  '), jest.fn())).toThrow(
      /GOOGLE_MAPS_API_KEY/,
    );
  });

  it('accepte un build preview avec la clé (Firebase et adresse https non exigés)', () => {
    const warn = jest.fn();
    expect(() => assertReleaseConfig(onEas('preview', 'cle-de-test'), warn)).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });

  it('build de développement sans clé : avertissement, pas de refus', () => {
    const warn = jest.fn();
    expect(() => assertReleaseConfig(onEas('development'), warn)).not.toThrow();
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/GOOGLE_MAPS_API_KEY/));
  });

  it('build de développement avec la clé : aucun avertissement', () => {
    const warn = jest.fn();
    assertReleaseConfig(onEas('development', 'cle-de-test'), warn);
    expect(warn).not.toHaveBeenCalled();
  });

  it('sur le PC (« eas build », « expo start ») : ni refus ni avertissement', () => {
    const warn = jest.fn();
    expect(() => assertReleaseConfig({ EAS_BUILD_PROFILE: 'preview' }, warn)).not.toThrow();
    expect(warn).not.toHaveBeenCalled();
  });
});

describe('app.config.ts', () => {
  const saved = { ...process.env };
  afterEach(() => {
    process.env = { ...saved };
  });
  const context = { config: { name: 'BusLive', slug: 'buslive' } } as ConfigContext;

  it('refuse un build de production EAS sans la clé Google Maps', () => {
    process.env = { ...saved, ...GOOD_RELEASE, GOOGLE_MAPS_API_KEY: '' };
    expect(() => appConfig(context)).toThrow(/GOOGLE_MAPS_API_KEY manquante/);
  });

  it('accepte un build de production complet et y met la clé', () => {
    process.env = { ...saved, ...GOOD_RELEASE };
    expect(appConfig(context).android?.config?.googleMaps?.apiKey).toBe('cle-de-test');
  });

  it('indique à l’app si le build a une clé Google Maps (extra.googleMapsConfigured)', () => {
    process.env = { ...saved, ...GOOD_RELEASE };
    expect(appConfig(context).extra?.googleMapsConfigured).toBe(true);
    process.env = { ...saved, GOOGLE_MAPS_API_KEY: '' };
    expect(appConfig(context).extra?.googleMapsConfigured).toBe(false);
  });
});
