import AsyncStorage from '@react-native-async-storage/async-storage';
import { isRtl, type Locale } from '@buslive/shared';
import { reloadAppAsync } from 'expo';
import { I18nManager } from 'react-native';

/**
 * Sens d'écriture (gauche → droite pour le français, droite → gauche pour l'arabe).
 *
 * React Native inverse toute l'interface en RTL grâce à I18nManager. Mais le
 * sens n'est lu qu'au DÉMARRAGE de l'app : après un changement, il faut
 * redémarrer. D'où les fonctions ci-dessous.
 *
 * Android (comme iOS) calcule au démarrage :
 *   isRTL = forceRTL || (allowRTL && langue du téléphone en RTL)
 * Les deux réglages sont gardés par l'app hôte : dans Expo Go, ce sont ceux
 * d'Expo Go, partagés par tous les projets ouverts et conservés d'une session à
 * l'autre. On fixe donc TOUJOURS les deux, d'après la langue de l'app : sinon
 * le français s'afficherait de droite à gauche sur un téléphone en arabe
 * (allowRTL), ou avec un réglage laissé par un autre projet (forceRTL).
 */

const RELOAD_GUARD_KEY = 'buslive.directionReload';

/**
 * Durée de validité du garde-fou : un redémarrage prend quelques secondes. Un
 * garde-fou plus ancien vient d'un démarrage précédent et ne doit pas empêcher
 * une nouvelle tentative.
 */
const RELOAD_GUARD_MS = 60_000;

type Direction = 'ltr' | 'rtl';

interface ReloadGuard {
  direction: Direction;
  at: number;
}

/**
 * Demande au système le sens correspondant à la langue (appliqué au prochain
 * démarrage). Renvoie true si le sens actuel est différent (un redémarrage est
 * nécessaire).
 */
export function requestDirection(locale: Locale): boolean {
  const rtl = isRtl(locale);
  I18nManager.allowRTL(rtl);
  I18nManager.forceRTL(rtl);
  return I18nManager.isRTL !== rtl;
}

export function restartApp(): Promise<void> {
  return reloadAppAsync('Changement du sens d’écriture');
}

/** Garde-fou enregistré, ou null (absent, ancien format ou illisible). */
async function readReloadGuard(): Promise<ReloadGuard | null> {
  const raw = await AsyncStorage.getItem(RELOAD_GUARD_KEY);
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      'direction' in value &&
      'at' in value &&
      (value.direction === 'ltr' || value.direction === 'rtl') &&
      typeof value.at === 'number'
    ) {
      return { direction: value.direction, at: value.at };
    }
  } catch {
    // Ancien format (« ltr » / « rtl » seul) : ignoré.
  }
  return null;
}

/**
 * Au démarrage : aligne le sens sur la langue de l'app, en redémarrant une fois
 * si besoin. Un garde-fou évite une boucle de redémarrages si le système refuse
 * le changement ; il ne vaut que pour le démarrage en cours (RELOAD_GUARD_MS).
 * Renvoie 'restarting' si l'app est en train de redémarrer.
 */
export async function ensureDirection(
  locale: Locale,
  now = Date.now(),
): Promise<'ready' | 'restarting'> {
  if (!requestDirection(locale)) {
    await AsyncStorage.removeItem(RELOAD_GUARD_KEY);
    return 'ready';
  }

  const wanted: Direction = isRtl(locale) ? 'rtl' : 'ltr';
  const guard = await readReloadGuard();
  if (guard?.direction === wanted && now - guard.at < RELOAD_GUARD_MS) {
    // Redémarrage déjà tenté à l'instant, sans effet : on continue dans le sens actuel.
    console.warn(
      `Impossible d'appliquer le sens « ${wanted} » : l'interface garde le sens actuel.`,
    );
    return 'ready';
  }

  const next: ReloadGuard = { direction: wanted, at: now };
  await AsyncStorage.setItem(RELOAD_GUARD_KEY, JSON.stringify(next));
  await restartApp();
  return 'restarting';
}
