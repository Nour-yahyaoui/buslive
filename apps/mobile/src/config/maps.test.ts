import { Platform } from 'react-native';

import { isExpoGo } from '@/live/environment';

import { mapsAvailable } from './maps';

jest.mock('@/live/environment', () => ({ isExpoGo: jest.fn(() => false) }));

/** Configuration de l'app vue par le code (Constants.expoConfig, issue d'app.config.ts). */
const mockExpoConfig: { extra?: Record<string, unknown> } = {};
jest.mock('expo-constants', () => ({
  __esModule: true,
  default: {
    get expoConfig() {
      return mockExpoConfig;
    },
  },
}));

function withExtra(extra: Record<string, unknown> | undefined) {
  mockExpoConfig.extra = extra;
}

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.mocked(isExpoGo).mockReturnValue(false);
});

afterEach(() => jest.restoreAllMocks());

describe('mapsAvailable', () => {
  it('build Android sans clé Google Maps : carte indisponible (elle ferait planter l’app)', () => {
    withExtra({ googleMapsConfigured: false });
    expect(mapsAvailable()).toBe(false);
    withExtra(undefined);
    expect(mapsAvailable()).toBe(false);
  });

  it('build Android avec une clé : carte disponible', () => {
    withExtra({ googleMapsConfigured: true });
    expect(mapsAvailable()).toBe(true);
  });

  it('Expo Go : carte disponible sans clé (Expo Go a la sienne)', () => {
    withExtra({ googleMapsConfigured: false });
    jest.mocked(isExpoGo).mockReturnValue(true);
    expect(mapsAvailable()).toBe(true);
  });

  it('iPhone : carte Apple, sans clé Google', () => {
    withExtra({ googleMapsConfigured: false });
    jest.replaceProperty(Platform, 'OS', 'ios');
    expect(mapsAvailable()).toBe(true);
  });
});
