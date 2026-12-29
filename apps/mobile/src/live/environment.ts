import { isRunningInExpoGo } from 'expo';

/**
 * L'app tourne-t-elle dans Expo Go ? Sur Android, Expo Go ne permet PAS la
 * localisation en arrière-plan : le partage ne fonctionne alors qu'app ouverte.
 * Il ne reçoit pas non plus les notifications push. Avec un build de
 * développement (EAS Build) ou l'app publiée, les deux marchent.
 *
 * isRunningInExpoGo (présence du module natif « ExpoGo ») est le test officiel,
 * celui qu'utilise expo-notifications. Constants.executionEnvironment ne
 * convient pas : « storeClient » désigne aussi un build de développement, et
 * avec le SDK 58 la valeur n'était pas « storeClient » dans Expo Go.
 */
export function isExpoGo(): boolean {
  return isRunningInExpoGo();
}
