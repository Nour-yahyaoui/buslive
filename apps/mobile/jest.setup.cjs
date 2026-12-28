// Préparation commune à tous les tests de l'app mobile.

// Adresse d'API factice (les tests simulent fetch, rien ne part sur le réseau).
process.env.EXPO_PUBLIC_API_URL = 'http://api.test/api/v1';

// AsyncStorage : remplacé par une version en mémoire fournie par la bibliothèque.
jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

// expo-secure-store : coffre-fort simulé en mémoire.
jest.mock('expo-secure-store', () => {
  const store = new Map();
  return {
    getItemAsync: jest.fn(async (key) => store.get(key) ?? null),
    setItemAsync: jest.fn(async (key, value) => {
      store.set(key, value);
    }),
    deleteItemAsync: jest.fn(async (key) => {
      store.delete(key);
    }),
    __reset: () => store.clear(),
  };
});

// NetInfo (état du réseau) : simulation fournie par la bibliothèque (en ligne).
jest.mock('@react-native-community/netinfo', () =>
  require('@react-native-community/netinfo/jest/netinfo-mock.js'),
);

// Icônes : remplacées par un composant vide (elles chargent un fichier de police,
// indisponible dans les tests). Les tests vérifient les textes, pas les icônes.
jest.mock('@expo/vector-icons/Ionicons', () => {
  const Icon = () => null;
  Icon.glyphMap = {};
  return { __esModule: true, default: Icon };
});

// expo-location : simulation des fonctions utilisées par l'app. Par défaut, les
// permissions sont accordées et aucune localisation en arrière-plan ne tourne ;
// un test peut changer une réponse (ex. hasStartedLocationUpdatesAsync → true).
jest.mock('expo-location', () => ({
  Accuracy: { Lowest: 1, Low: 2, Balanced: 3, High: 4, Highest: 5, BestForNavigation: 6 },
  ActivityType: { Other: 1, AutomotiveNavigation: 2, Fitness: 3, OtherNavigation: 4 },
  // Lecture de la permission sans la redemander (retour des réglages du téléphone).
  getForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestForegroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  requestBackgroundPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getCurrentPositionAsync: jest.fn(async () => null),
  getLastKnownPositionAsync: jest.fn(async () => null),
  watchPositionAsync: jest.fn(async () => ({ remove: jest.fn() })),
  startLocationUpdatesAsync: jest.fn(async () => undefined),
  stopLocationUpdatesAsync: jest.fn(async () => undefined),
  hasStartedLocationUpdatesAsync: jest.fn(async () => false),
}));

// expo-task-manager : defineTask garde la tâche ; un test la retrouve avec
// jest.mocked(TaskManager.defineTask).mock.calls pour l'exécuter lui-même.
jest.mock('expo-task-manager', () => ({
  defineTask: jest.fn(),
  isTaskRegisteredAsync: jest.fn(async () => false),
}));

// expo-keep-awake (écran allumé pendant un partage « app ouverte ») : sans effet.
jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(),
}));
