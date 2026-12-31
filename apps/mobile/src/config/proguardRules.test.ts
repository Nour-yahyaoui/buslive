import type { ConfigContext, ExpoConfig } from 'expo/config';

import appConfig from '../../app.config';
import appJson from '../../app.json';

/**
 * Règles R8 ajoutées aux builds release (preview, production) par
 * expo-build-properties. Depuis AGP 9, R8 ne garde plus le constructeur sans
 * argument d'une classe gardée par « -keep class X » : les classes que
 * WorkManager 2.9.1 (dépendance de react-native-maps) crée par réflexion
 * perdaient le leur, et l'app plantait au démarrage
 * (« Failed to create an instance of class androidx.work.impl.WorkDatabase »).
 * Voir docs/DEPLOIEMENT.md (§ 8.6).
 */
const REQUIRED_RULES = [
  // Base de WorkManager, créée par Room avec Class.newInstance().
  '-keep class * extends androidx.room.RoomDatabase { <init>(); }',
  // InputMerger de WorkManager, créés par réflexion à chaque tâche.
  '-keepclassmembers class * extends androidx.work.InputMerger { <init>(); }',
];

type Plugins = ExpoConfig['plugins'];

/** Règles du plugin expo-build-properties, une par ligne (undefined si absent). */
function extraProguardRules(plugins: Plugins): string[] | undefined {
  const entry = plugins?.find(
    (plugin) => Array.isArray(plugin) && plugin[0] === 'expo-build-properties',
  );
  if (!Array.isArray(entry)) return undefined;
  const options = entry[1] as { android?: { extraProguardRules?: string } } | undefined;
  return options?.android?.extraProguardRules?.split('\n').map((line) => line.trim());
}

describe('règles R8 (expo-build-properties)', () => {
  it('app.json garde les constructeurs créés par réflexion par WorkManager', () => {
    // La liste exacte n'est pas imposée : d'autres règles peuvent s'ajouter.
    expect(extraProguardRules(appJson.expo.plugins as Plugins)).toEqual(
      expect.arrayContaining(REQUIRED_RULES),
    );
  });

  it('app.config.ts transmet le plugin et ses règles au build', () => {
    const context = { config: appJson.expo } as unknown as ConfigContext;
    expect(extraProguardRules(appConfig(context).plugins)).toEqual(
      expect.arrayContaining(REQUIRED_RULES),
    );
  });
});
