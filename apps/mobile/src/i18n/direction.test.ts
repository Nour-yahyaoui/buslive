import AsyncStorage from '@react-native-async-storage/async-storage';
import { reloadAppAsync } from 'expo';
import { I18nManager } from 'react-native';

import { ensureDirection, requestDirection } from './direction';

jest.mock('expo', () => ({ reloadAppAsync: jest.fn(async () => undefined) }));

/**
 * Simulation d'Android (I18nUtil de React Native) :
 *   isRTL = forceRTL || (allowRTL && langue du téléphone en RTL)
 * Les deux réglages sont gardés dans les préférences de l'app hôte (dans Expo Go :
 * celles d'Expo Go, partagées par tous les projets) et ne sont lus qu'au démarrage.
 */
const android = {
  prefs: { allowRTL: true, forceRTL: false },
  phoneRtl: false,
  /** Le système refuse-t-il les changements (aucun effet au redémarrage) ? */
  frozen: false,
  isRTL: false,
  boot() {
    if (this.frozen) return;
    this.isRTL = this.prefs.forceRTL || (this.prefs.allowRTL && this.phoneRtl);
  },
};

/** Démarre l'app comme le fait app/_layout.tsx, avec les redémarrages demandés. */
async function startApp(locale: 'fr' | 'ar'): Promise<number> {
  let restarts = 0;
  android.boot();
  while ((await ensureDirection(locale)) === 'restarting') {
    restarts++;
    if (restarts > 3) throw new Error('boucle de redémarrages');
    android.boot();
  }
  return restarts;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.mocked(reloadAppAsync).mockClear();
  android.prefs = { allowRTL: true, forceRTL: false };
  android.phoneRtl = false;
  android.frozen = false;
  android.boot();
  Object.defineProperty(I18nManager, 'isRTL', { get: () => android.isRTL, configurable: true });
  jest.spyOn(I18nManager, 'allowRTL').mockImplementation((allow) => {
    android.prefs.allowRTL = allow;
  });
  jest.spyOn(I18nManager, 'forceRTL').mockImplementation((force) => {
    android.prefs.forceRTL = force;
  });
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

describe('ensureDirection : le sens suit la langue de l’app au démarrage', () => {
  it('français sur un téléphone en français : gauche → droite, sans redémarrage', async () => {
    expect(await startApp('fr')).toBe(0);
    expect(android.isRTL).toBe(false);
  });

  it('français sur un téléphone en arabe : gauche → droite après un redémarrage', async () => {
    android.phoneRtl = true;
    await startApp('fr');
    expect(android.isRTL).toBe(false);
    // Et au démarrage suivant, plus aucun redémarrage.
    expect(await startApp('fr')).toBe(0);
    expect(android.isRTL).toBe(false);
  });

  it('arabe sur un téléphone en français : droite → gauche', async () => {
    await startApp('ar');
    expect(android.isRTL).toBe(true);
  });

  it('réglage RTL laissé dans Expo Go (autre projet ou ancienne session) : ignoré', async () => {
    android.prefs = { allowRTL: true, forceRTL: true };
    await startApp('fr');
    expect(android.isRTL).toBe(false);
  });

  it('retour au français après l’arabe, sur un téléphone en arabe', async () => {
    android.phoneRtl = true;
    await startApp('ar');
    expect(android.isRTL).toBe(true);
    await startApp('fr');
    expect(android.isRTL).toBe(false);
  });

  it('garde-fou laissé par un ancien démarrage raté : il ne bloque plus la correction', async () => {
    // Une version précédente a abandonné (garde-fou « ltr » resté en mémoire)
    // et l'app est restée de droite à gauche.
    android.phoneRtl = true;
    android.boot();
    await AsyncStorage.setItem('buslive.directionReload', 'ltr');
    await startApp('fr');
    expect(android.isRTL).toBe(false);
  });

  it('système qui refuse le changement : un seul redémarrage, puis l’app continue', async () => {
    android.phoneRtl = true;
    android.boot();
    android.frozen = true;
    expect(await startApp('fr')).toBe(1);
    expect(reloadAppAsync).toHaveBeenCalledTimes(1);
    expect(console.warn).toHaveBeenCalled();
  });
});

describe('requestDirection (changement de langue dans le Profil)', () => {
  it('demande un redémarrage seulement si le sens change', () => {
    expect(requestDirection('fr')).toBe(false);
    expect(requestDirection('ar')).toBe(true);
  });

  it('français choisi sur un téléphone en arabe : le redémarrage donne gauche → droite', () => {
    android.phoneRtl = true;
    android.boot();
    expect(requestDirection('fr')).toBe(true);
    android.boot();
    expect(android.isRTL).toBe(false);
  });
});
