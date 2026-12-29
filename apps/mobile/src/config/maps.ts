import Constants from 'expo-constants';
import { Platform } from 'react-native';

import { isExpoGo } from '@/live/environment';

/**
 * La carte Google Maps peut-elle s'afficher ?
 *
 * Sur Android, un build natif (développement, preview, production) sans clé
 * « Maps SDK for Android » PLANTE dès que la carte est créée : l'erreur est
 * native, impossible à intercepter en JavaScript. Il faut donc ne pas créer la
 * carte et afficher un message (MapUnavailable). app.config.ts indique si le
 * build a une clé (extra.googleMapsConfigured).
 *
 * - Expo Go a sa propre clé : toujours disponible ;
 * - iPhone : carte Apple (aucun « provider » Google demandé), sans clé.
 *
 * Build de développement : la configuration lue ici vient du PC (serveur de
 * développement), pas du build. La clé doit donc aussi être dans
 * apps/mobile/.env.local, sinon la carte est remplacée par le message.
 */
export function mapsAvailable(): boolean {
  if (Platform.OS !== 'android') return true;
  if (isExpoGo()) return true;
  return Constants.expoConfig?.extra?.googleMapsConfigured === true;
}
