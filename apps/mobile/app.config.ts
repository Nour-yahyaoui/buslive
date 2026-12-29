import type { ConfigContext, ExpoConfig } from 'expo/config';

/**
 * Configuration dynamique : reprend app.json et y ajoute ce qui ne doit pas
 * être versionné. Les valeurs viennent de variables d'environnement :
 * - sur EAS Build : variables de l'environnement EAS (development, preview,
 *   production), créées avec « eas env:create » ;
 * - pour un build local : apps/mobile/.env.local.
 *
 * GOOGLE_SERVICES_JSON (fichier) : google-services.json de Firebase, pour les
 * notifications push.
 *
 * GOOGLE_MAPS_API_KEY : clé « Maps SDK for Android ». Seul Expo Go a sa propre
 * clé : dans tout build natif (développement, preview, production), Google
 * Maps fait PLANTER l'app à l'ouverture de la carte s'il n'y en a pas (erreur
 * native, impossible à intercepter en JavaScript). À restreindre à l'app dans
 * Google Cloud (nom de package + empreinte SHA-1 de la clé de signature).
 * L'app sait si le build a une clé (extra.googleMapsConfigured) et affiche
 * alors un message à la place de la carte (src/config/maps.ts).
 *
 * Builds sur EAS (assertReleaseConfig ci-dessous) :
 * - production : ces deux variables et EXPO_PUBLIC_API_URL (https://…/api/v1)
 *   sont OBLIGATOIRES, sinon le build s'arrête avec la liste de ce qui manque ;
 * - preview (et tout profil autre que development) : la clé Google Maps est
 *   obligatoire ;
 * - development : sans clé, un avertissement (la carte sera remplacée par un
 *   message).
 *
 * Les fonctions de vérification sont ICI, et non dans un fichier importé : Expo
 * transpile app.config.ts, mais pas les fichiers TypeScript qu'il importerait.
 * Elles sont pures, testées dans src/config/appConfig.test.ts.
 */

/** Variables d'environnement lues (process.env, ou un objet dans les tests). */
export type BuildEnv = Readonly<Record<string, string | undefined>>;

/** Chemin de l'API : toutes les routes sont sous /api/v1. */
const API_PATH = '/api/v1';

function isSet(value: string | undefined): value is string {
  return value !== undefined && value.trim() !== '';
}

/**
 * Profil EAS du build, seulement sur une machine de build EAS (EAS_BUILD) ;
 * null ailleurs. « eas build » lit aussi cette configuration sur le PC, où les
 * variables de visibilité « secret » (GOOGLE_SERVICES_JSON) ne sont pas
 * disponibles : y vérifier refuserait un build correct.
 */
export function easBuildProfile(env: BuildEnv): string | null {
  const onEasBuilder = env.EAS_BUILD === 'true' || env.EAS_BUILD === '1';
  return onEasBuilder ? (env.EAS_BUILD_PROFILE ?? null) : null;
}

/** Build du profil « production », sur une machine de build EAS. */
export function isProductionEasBuild(env: BuildEnv): boolean {
  return easBuildProfile(env) === 'production';
}

/** Conséquence d'un build natif sans clé Google Maps. */
const MAPS_KEY_CONSEQUENCE =
  'Google Maps fait planter l’app à l’ouverture de la carte (seul Expo Go a sa propre clé)';

/**
 * Problèmes de la configuration d'une version publiée (liste vide : tout va bien).
 * Sans ces vérifications, un oubli donnait quand même une app, mais cassée :
 * carte vide, aucune notification push, ou plantage au premier appel à l'API
 * (adresse absente ; en http, Android bloque les requêtes d'une version publiée).
 */
export function releaseConfigProblems(env: BuildEnv): string[] {
  const problems: string[] = [];
  if (!isSet(env.GOOGLE_MAPS_API_KEY)) {
    problems.push(`GOOGLE_MAPS_API_KEY manquante : ${MAPS_KEY_CONSEQUENCE}.`);
  }
  if (!isSet(env.GOOGLE_SERVICES_JSON)) {
    problems.push(
      'GOOGLE_SERVICES_JSON manquante (fichier google-services.json) : aucune notification push.',
    );
  }
  const apiUrl = env.EXPO_PUBLIC_API_URL;
  if (!isSet(apiUrl)) {
    problems.push(
      `EXPO_PUBLIC_API_URL manquante (ex. https://<domaine>${API_PATH}) : l'app planterait.`,
    );
  } else {
    let url: URL | undefined;
    try {
      url = new URL(apiUrl.trim());
    } catch {
      problems.push(`EXPO_PUBLIC_API_URL invalide : « ${apiUrl} ».`);
    }
    if (url && url.protocol !== 'https:') {
      problems.push(
        'EXPO_PUBLIC_API_URL doit commencer par https:// (Android bloque http dans une version publiée).',
      );
    }
    if (url && url.pathname.replace(/\/+$/, '') !== API_PATH) {
      problems.push(`EXPO_PUBLIC_API_URL doit finir par ${API_PATH} (reçu : « ${apiUrl} »).`);
    }
  }
  return problems;
}

/**
 * Arrête un build EAS mal configuré :
 * - production : avec la liste de TOUS les problèmes (une seule correction à
 *   faire, pas un aller-retour par variable) ;
 * - preview (et tout profil autre que development) : sans clé Google Maps ;
 * - development : seulement un avertissement (warn) sans clé Google Maps.
 * Ne fait rien hors d'une machine de build EAS (PC, Expo Go, CI).
 */
export function assertReleaseConfig(
  env: BuildEnv,
  warn: (message: string) => void = console.warn,
): void {
  const profile = easBuildProfile(env);
  if (profile === null) return;

  if (profile === 'production') {
    const problems = releaseConfigProblems(env);
    if (problems.length === 0) return;
    throw new Error(
      [
        'Build de production refusé : configuration incomplète.',
        ...problems.map((problem) => `- ${problem}`),
        'Variables à déclarer dans l’environnement « production » d’EAS (eas env:create),',
        'voir apps/mobile/README.md, « Publier sur Google Play ».',
      ].join('\n'),
    );
  }

  if (isSet(env.GOOGLE_MAPS_API_KEY)) return;
  if (profile === 'development') {
    warn(
      [
        `Build de développement sans GOOGLE_MAPS_API_KEY : ${MAPS_KEY_CONSEQUENCE}.`,
        'L’app affichera un message à la place de la carte. Voir apps/mobile/README.md,',
        '« Build de développement (EAS) ».',
      ].join('\n'),
    );
    return;
  }
  throw new Error(
    [
      `Build « ${profile} » refusé, GOOGLE_MAPS_API_KEY manquante : ${MAPS_KEY_CONSEQUENCE}.`,
      `À déclarer dans l’environnement « ${profile} » d’EAS :`,
      `eas env:create --name GOOGLE_MAPS_API_KEY --environment ${profile} --visibility sensitive`,
    ].join('\n'),
  );
}

export default ({ config }: ConfigContext): ExpoConfig => {
  assertReleaseConfig(process.env);
  const googleServicesFile = process.env.GOOGLE_SERVICES_JSON;
  const googleMapsApiKey = process.env.GOOGLE_MAPS_API_KEY;
  return {
    ...config,
    name: config.name ?? 'BusLive',
    slug: config.slug ?? 'buslive',
    android: {
      ...config.android,
      ...(googleServicesFile && { googleServicesFile }),
      ...(isSet(googleMapsApiKey) && {
        config: { ...config.android?.config, googleMaps: { apiKey: googleMapsApiKey } },
      }),
    },
    // Lu par l'app (src/config/maps.ts) : sans clé, la carte est remplacée par un message.
    extra: { ...config.extra, googleMapsConfigured: isSet(googleMapsApiKey) },
  };
};
