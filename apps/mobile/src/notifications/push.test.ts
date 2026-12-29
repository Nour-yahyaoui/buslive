import { Platform } from 'react-native';

import { isExpoGo } from '@/live/environment';

import {
  configureNotifications,
  NOTIFICATION_NATIVE_MODULES,
  pushSupport,
  unregisterThisDevice,
} from './push';

/**
 * Environnement natif simulé : Expo Go ou non (module natif « ExpoGo », comme
 * isRunningInExpoGo d'expo), et modules natifs présents dans l'app.
 */
const mockNative = { expoGo: false, modules: new Set<string>() };

jest.mock('expo', () => ({
  isRunningInExpoGo: () => mockNative.expoGo,
  requireOptionalNativeModule: (name: string) => (mockNative.modules.has(name) ? {} : null),
}));

// Dans une vraie app, charger expo-notifications sans ses modules natifs lève
// « Cannot find native module … », et Metro AFFICHE cette erreur même si la
// promesse de import() est interceptée. Il ne doit donc pas être chargé : push.ts
// refuse avant de le charger (UNAVAILABLE_MESSAGE), ce que vérifient les tests.
const UNAVAILABLE = 'Notifications push indisponibles';

jest.mock('@/api/me', () => ({ unregisterPushDevice: jest.fn(async () => undefined) }));

const CHANNEL_NAMES = {
  approaching: 'Bus qui approche',
  incidents: 'Perturbations',
  rides: 'Covoiturage',
  account: 'Mon compte',
};

/** Modules natifs d'Expo Go sur Android : les push (FCM) en ont été retirés. */
const EXPO_GO_MODULES = NOTIFICATION_NATIVE_MODULES.filter(
  (name) => name !== 'ExpoTopicSubscriptionModule',
);

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  mockNative.expoGo = false;
  mockNative.modules = new Set(NOTIFICATION_NATIVE_MODULES);
});

afterEach(() => jest.restoreAllMocks());

describe('isExpoGo', () => {
  it('suit isRunningInExpoGo d’expo (le test utilisé par expo-notifications)', () => {
    mockNative.expoGo = true;
    expect(isExpoGo()).toBe(true);
    mockNative.expoGo = false;
    expect(isExpoGo()).toBe(false);
  });
});

describe('pushSupport : expo-notifications n’est chargé que s’il peut l’être', () => {
  it('Expo Go : « expoGo », module jamais chargé, aucune erreur', async () => {
    mockNative.expoGo = true;
    mockNative.modules = new Set(EXPO_GO_MODULES);

    expect(pushSupport()).toBe('expoGo');
    await expect(unregisterThisDevice()).resolves.toBeUndefined();
    await expect(configureNotifications(CHANNEL_NAMES)).rejects.toThrow(UNAVAILABLE);
  });

  it('module natif absent hors d’Expo Go : « unavailable », module jamais chargé', async () => {
    mockNative.modules = new Set(EXPO_GO_MODULES);

    expect(pushSupport()).toBe('unavailable');
    await expect(unregisterThisDevice()).resolves.toBeUndefined();
    await expect(configureNotifications(CHANNEL_NAMES)).rejects.toThrow(UNAVAILABLE);
  });

  it('iPhone : « platform »', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    expect(pushSupport()).toBe('platform');
  });

  it('build avec tous les modules natifs : « supported »', () => {
    expect(pushSupport()).toBe('supported');
  });
});

// L'app mobile n'a pas les types de Node : les modules utiles au test sont
// chargés par jest.requireActual, avec le strict nécessaire de leurs types.
interface FsModule {
  readdirSync(dir: string): string[];
  readFileSync(file: string, encoding: 'utf8'): string;
}
interface PathModule {
  join(...parts: string[]): string;
  dirname(file: string): string;
}
interface NodeModuleModule {
  createRequire(from: string): { resolve(id: string): string };
}

describe('NOTIFICATION_NATIVE_MODULES', () => {
  it('contient chaque module natif exigé au chargement par expo-notifications (Android)', () => {
    // Une mise à jour d'expo-notifications qui ajoute un module natif fait échouer ce test.
    const fs = jest.requireActual<FsModule>('fs');
    const path = jest.requireActual<PathModule>('path');
    const { createRequire } = jest.requireActual<NodeModuleModule>('module');
    const packageJson = createRequire(expect.getState().testPath ?? '').resolve(
      'expo-notifications/package.json',
    );
    const build = path.join(path.dirname(packageJson), 'build');
    const required = new Set<string>();
    for (const file of fs.readdirSync(build)) {
      if (!file.endsWith('.js') || /\.(ios|web)\.js$/.test(file)) continue;
      const source = fs.readFileSync(path.join(build, file), 'utf8');
      for (const match of source.matchAll(/requireNativeModule\('([^']+)'\)/g)) {
        required.add(match[1]!);
      }
    }
    expect(required.size).toBeGreaterThan(0);
    expect([...required].sort()).toEqual([...NOTIFICATION_NATIVE_MODULES].sort());
  });
});
