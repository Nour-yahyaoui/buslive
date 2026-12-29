// Tests des écrans de app/ (un fichier de test placé dans app/ deviendrait une
// route expo-router) : états de chargement, d'erreur et liste vide, et quelques
// actions (réglages, lien de confidentialité, confirmation d'envoi).
import type { LineSummary, NearbyStop } from '@buslive/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { router, useLocalSearchParams } from 'expo-router';
import i18n from 'i18next';
import type { ReactElement } from 'react';
import { initReactI18next } from 'react-i18next';
import { Alert, AppState, type AppStateStatus, Linking, StyleSheet } from 'react-native';

import {
  fetchLocalities,
  fetchMyRides,
  fetchNearbyLouage,
  fetchRide,
  searchRides,
} from '@/api/alternatives';
import { ApiError, NetworkError } from '@/api/errors';
import { fetchAlerts, fetchNotifications } from '@/api/me';
import { fetchLines, fetchNearbyStops, queryKeys } from '@/api/network';
import { proposeStop } from '@/api/proposals';
import { useLineVehicles } from '@/live/useLineVehicles';
import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';
import { fontSizes, lightColors } from '@/theme/tokens';

import AlertsScreen from '../app/(tabs)/alerts';
import MapScreen from '../app/(tabs)/index';
import LinesScreen from '../app/(tabs)/lines';
import ReportScreen from '../app/(tabs)/report';
import AlternativesScreen from '../app/alternatives';
import RegisterScreen from '../app/auth/register';
import RideScreen from '../app/rides/[id]';
import ShareScreen from '../app/share';
import ProposeStopScreen from '../app/stops/propose';

// expo-router ne se charge pas sous Jest (publié en ESM seulement).
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), navigate: jest.fn() },
  Stack: { Screen: () => null },
  useLocalSearchParams: jest.fn(() => ({})),
}));

// Carte native : remplacée par une simple vue (animateToRegion sans effet).
jest.mock('react-native-maps', () => {
  const { createElement, forwardRef, useImperativeHandle } = jest.requireActual('react');
  const { View } = jest.requireActual('react-native');
  const MapView = forwardRef((props: object, ref: unknown) => {
    useImperativeHandle(ref, () => ({ animateToRegion: () => undefined }));
    return createElement(View, { ...props, testID: 'map-view' });
  });
  return { __esModule: true, default: MapView, Marker: View };
});

// Utilisateur connecté (les écrans testés le demandent tous, sauf l'inscription).
const mockAuth = {
  state: { status: 'signedIn', user: { id: 'u1', displayName: 'Passager', role: 'USER' } },
  register: jest.fn(),
};
jest.mock('@/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));
jest.mock('@/notifications/PushProvider', () => ({
  usePush: () => ({ support: 'supported', permission: 'granted' }),
}));
jest.mock('@/live/ShareProvider', () => ({
  LocationPermissionError: class LocationPermissionError extends Error {},
  useShare: () => ({ status: { kind: 'idle' }, start: jest.fn(), stop: jest.fn() }),
}));
// Build de développement (pas Expo Go) : l'information sur la localisation s'affiche.
jest.mock('@/live/environment', () => ({ isExpoGo: () => false }));
jest.mock('@/live/useLineVehicles', () => ({ useLineVehicles: jest.fn(() => []) }));
// Carte Google Maps disponible (clé dans le build), sauf dans le test qui la retire.
const mockMaps = { available: true };
jest.mock('@/config/maps', () => ({ mapsAvailable: () => mockMaps.available }));
jest.mock('@/favorites/useFavorites', () => ({ useFavorites: () => ({ favorites: undefined }) }));

// Appels à l'API simulés (rien ne part sur le réseau).
jest.mock('@/api/network', () => ({
  ...jest.requireActual('@/api/network'),
  fetchLines: jest.fn(),
  fetchLine: jest.fn(),
  fetchNearbyStops: jest.fn(),
}));
jest.mock('@/api/me', () => ({
  fetchAlerts: jest.fn(),
  fetchNotifications: jest.fn(),
  markNotificationsRead: jest.fn(),
  updateAlert: jest.fn(),
}));
jest.mock('@/api/alternatives', () => ({
  fetchLocalities: jest.fn(),
  fetchMyRides: jest.fn(),
  fetchNearbyLouage: jest.fn(),
  searchRides: jest.fn(),
  fetchRide: jest.fn(),
  cancelRide: jest.fn(),
  cancelRideRequest: jest.fn(),
  flagRide: jest.fn(),
  requestRide: jest.fn(),
  respondRideRequest: jest.fn(),
}));
jest.mock('@/api/proposals', () => ({ proposeStop: jest.fn() }));

const line: LineSummary = {
  id: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
  code: '10',
  nameFr: 'Mahdia – Ksour Essef',
  nameAr: 'المهدية – قصور الساف',
  type: 'SUBURBAN',
  color: '#0E7490',
  governorateCode: 'TN-53',
  operator: null,
  directions: [
    {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      direction: 'OUTBOUND',
      headsignFr: 'vers Ksour Essef',
      headsignAr: 'نحو قصور الساف',
    },
  ],
};

/** Une requête qui ne répond jamais (chargement en cours). */
const never = () => new Promise<never>(() => undefined);

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(useLocalSearchParams).mockReturnValue({});
  jest.mocked(fetchNearbyStops).mockResolvedValue([]);
  jest.mocked(useLineVehicles).mockReturnValue([]);
  mockMaps.available = true;
});

async function renderScreen(ui: ReactElement, client?: QueryClient) {
  const queryClient =
    client ??
    new QueryClient({
      // Pas de nouvel essai (l'erreur s'affiche tout de suite) ; gcTime infini : pas de minuteur
      // de nettoyage (celui d'une mutation, 5 min par défaut, empêcherait Jest de s'arrêter).
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { gcTime: Infinity },
      },
    });
  await render(
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>{ui}</ThemeProvider>
    </QueryClientProvider>,
  );
  return queryClient;
}

describe('Lignes', () => {
  it('garde la liste (en cache) quand son rafraîchissement échoue', async () => {
    const client = new QueryClient({
      defaultOptions: {
        queries: { retry: false, gcTime: Infinity },
        mutations: { gcTime: Infinity },
      },
    });
    // Liste déjà en cache (hors ligne) ; le rechargement au démarrage échoue.
    client.setQueryData(queryKeys.lines, [line]);
    jest.mocked(fetchLines).mockRejectedValue(new NetworkError());
    await renderScreen(<LinesScreen />, client);

    await waitFor(() => expect(client.getQueryState(queryKeys.lines)?.status).toBe('error'));
    expect(screen.getByText('Mahdia – Ksour Essef')).toBeTruthy();
    expect(screen.queryByText('Impossible de charger les lignes.')).toBeNull();
  });
});

describe('Alertes', () => {
  it('notifications en erreur : message et « Réessayer », pas « aucune notification »', async () => {
    jest.mocked(fetchAlerts).mockResolvedValue([]);
    jest.mocked(fetchNotifications).mockRejectedValue(new NetworkError());
    await renderScreen(<AlertsScreen />);

    expect(await screen.findByText('Impossible de charger tes notifications.')).toBeTruthy();
    expect(screen.queryByText('Aucune notification pour le moment.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
    expect(fetchNotifications).toHaveBeenCalledTimes(2);
  });

  it('alertes en erreur : message et « Réessayer »', async () => {
    jest.mocked(fetchAlerts).mockRejectedValue(new NetworkError());
    jest.mocked(fetchNotifications).mockResolvedValue({ items: [], unread: 0 });
    await renderScreen(<AlertsScreen />);

    expect(await screen.findByText('Impossible de charger tes alertes.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
    expect(fetchAlerts).toHaveBeenCalledTimes(2);
  });
});

describe('Alternatives', () => {
  it('covoiturage en erreur : message, pas « aucun trajet »', async () => {
    jest.mocked(fetchLocalities).mockResolvedValue([]);
    jest.mocked(fetchNearbyLouage).mockResolvedValue([]);
    jest.mocked(fetchMyRides).mockResolvedValue({ offers: [], requested: [] });
    jest.mocked(searchRides).mockRejectedValue(new NetworkError());
    await renderScreen(<AlternativesScreen />);

    expect(await screen.findByText('Impossible de charger les trajets.')).toBeTruthy();
    expect(screen.queryByText('Aucun trajet proposé pour le moment.')).toBeNull();
  });

  it('« Mes covoiturages » en erreur : message et « Réessayer »', async () => {
    jest.mocked(fetchLocalities).mockResolvedValue([]);
    jest.mocked(fetchNearbyLouage).mockResolvedValue([]);
    jest.mocked(searchRides).mockResolvedValue([]);
    jest.mocked(fetchMyRides).mockRejectedValue(new NetworkError());
    await renderScreen(<AlternativesScreen />);

    expect(await screen.findByText('Impossible de charger tes covoiturages.')).toBeTruthy();
    expect(screen.getByText('Mes covoiturages')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
    expect(fetchMyRides).toHaveBeenCalledTimes(2);
  });
});

describe('Détail d’un trajet', () => {
  beforeEach(() => jest.mocked(useLocalSearchParams).mockReturnValue({ id: 'ride-1' }));

  it('trajet introuvable (404) : « ce trajet n’existe plus »', async () => {
    jest.mocked(fetchRide).mockRejectedValue(new ApiError(404, 'Trajet introuvable.'));
    await renderScreen(<RideScreen />);
    expect(await screen.findByText('Ce trajet n’existe plus.')).toBeTruthy();
  });

  it('autre erreur : message d’erreur et « Réessayer », pas « introuvable »', async () => {
    jest.mocked(fetchRide).mockRejectedValue(new NetworkError());
    await renderScreen(<RideScreen />);

    expect(await screen.findByText('Une erreur est survenue.')).toBeTruthy();
    expect(screen.queryByText('Ce trajet n’existe plus.')).toBeNull();
    await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
    expect(fetchRide).toHaveBeenCalledTimes(2);
  });
});

describe('Signaler', () => {
  async function chooseNotCame() {
    await renderScreen(<ReportScreen />);
    await fireEvent.press(screen.getByText('Pas venu'));
  }

  it('lignes en cours de chargement : indicateur', async () => {
    jest.mocked(fetchLines).mockImplementation(never);
    await chooseNotCame();
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
  });

  it('lignes en erreur : message et « Réessayer »', async () => {
    jest.mocked(fetchLines).mockRejectedValue(new NetworkError());
    await chooseNotCame();
    expect(await screen.findByText('Impossible de charger les lignes.')).toBeTruthy();
    await fireEvent.press(screen.getByRole('button', { name: 'Réessayer' }));
    expect(fetchLines).toHaveBeenCalledTimes(2);
  });

  it('aucune ligne : message', async () => {
    jest.mocked(fetchLines).mockResolvedValue([]);
    await chooseNotCame();
    expect(await screen.findByText('Aucune ligne disponible pour le moment.')).toBeTruthy();
  });
});

describe('Carte', () => {
  it('bus en direct : le lecteur d’écran annonce sa ligne', async () => {
    const stop: NearbyStop = {
      id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
      code: 'rejiche-centre',
      nameFr: 'Rejiche – Centre',
      nameAr: 'رجيش – المركز',
      latitude: 35.4705,
      longitude: 11.0336,
      locality: null,
      distanceMeters: 120,
      lines: [{ id: line.id, code: line.code, color: line.color }],
    };
    jest.mocked(fetchNearbyStops).mockResolvedValue([stop]);
    jest.mocked(useLineVehicles).mockReturnValue([
      {
        id: 'bus-1',
        lineId: line.id,
        directionId: line.directions[0]!.id,
        latitude: 35.471,
        longitude: 11.034,
        progressMinutes: 4,
        sharers: 1,
        updatedAt: new Date().toISOString(),
      },
    ]);
    await renderScreen(<MapScreen />);

    expect(await screen.findByLabelText('Bus de la ligne 10, en direct')).toBeTruthy();
  });

  it('build sans clé Google Maps : message à la place de la carte, arrêts proches toujours listés', async () => {
    mockMaps.available = false;
    jest.mocked(fetchNearbyStops).mockResolvedValue([
      {
        id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a',
        code: 'rejiche-centre',
        nameFr: 'Rejiche – Centre',
        nameAr: 'رجيش – المركز',
        latitude: 35.4705,
        longitude: 11.0336,
        locality: null,
        distanceMeters: 120,
        lines: [{ id: line.id, code: line.code, color: line.color }],
      },
    ]);
    await renderScreen(<MapScreen />);

    expect(await screen.findByText('Carte indisponible dans cette version de l’app.')).toBeTruthy();
    // La carte native n'est pas créée : sans clé, elle ferait planter l'app.
    expect(screen.queryByTestId('map-view')).toBeNull();
    expect(screen.queryByText('Rechercher dans cette zone')).toBeNull();
    expect(await screen.findByText('Rejiche – Centre')).toBeTruthy();
  });

  it('position refusée : bouton « Ouvrir les réglages »', async () => {
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({
      status: 'denied',
    } as Location.LocationPermissionResponse);
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    await renderScreen(<MapScreen />);

    await fireEvent.press(await screen.findByRole('button', { name: 'Ouvrir les réglages' }));
    expect(openSettings).toHaveBeenCalledTimes(1);
  });

  it('retour des réglages avec la position autorisée : la carte le voit sans redémarrer', async () => {
    const listeners: ((state: AppStateStatus) => void)[] = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    });
    jest.mocked(Location.requestForegroundPermissionsAsync).mockResolvedValueOnce({
      status: 'denied',
    } as Location.LocationPermissionResponse);
    await renderScreen(<MapScreen />);
    const denied = 'Position non autorisée : la carte est centrée sur Mahdia.';
    expect(await screen.findByText(denied)).toBeTruthy();

    // Autorisée dans les réglages du téléphone, puis retour dans l'app.
    jest.mocked(Location.getForegroundPermissionsAsync).mockResolvedValueOnce({
      status: 'granted',
    } as Location.LocationPermissionResponse);
    await act(async () => {
      for (const listener of listeners) listener('active');
    });

    await waitFor(() => expect(screen.queryByText(denied)).toBeNull());
    // Sans nouvelle demande de permission (la fenêtre système ne réapparaît pas).
    expect(Location.requestForegroundPermissionsAsync).toHaveBeenCalledTimes(1);
  });
});

describe('Inscription', () => {
  it('mentionne la politique de confidentialité, avec un lien', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
    await renderScreen(<RegisterScreen />);

    expect(
      screen.getByText(
        'En créant un compte, tu confirmes avoir lu la politique de confidentialité.',
      ),
    ).toBeTruthy();
    await fireEvent.press(screen.getByRole('link', { name: 'Politique de confidentialité' }));
    expect(openURL).toHaveBeenCalledWith('http://api.test/legal/privacy?lang=fr');
  });

  it('après l’inscription : prévient qu’un lien de confirmation est parti par email', async () => {
    mockAuth.register.mockResolvedValue(undefined);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderScreen(<RegisterScreen />);

    await fireEvent.changeText(screen.getByLabelText('Nom affiché'), 'Passager');
    await fireEvent.changeText(screen.getByLabelText('Adresse email'), 'passager@example.tn');
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), 'un-mot-de-passe-solide');
    await fireEvent.press(screen.getByRole('button', { name: 'Créer mon compte' }));

    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledWith(
      'Vérifie tes emails',
      expect.stringContaining('passager@example.tn'),
    );
  });
});

describe('Proposer un arrêt', () => {
  it('après l’envoi : message de confirmation, puis retour', async () => {
    const point = { latitude: 35.5047, longitude: 11.0622 };
    jest
      .mocked(useLocalSearchParams)
      .mockReturnValue({ lat: String(point.latitude), lng: String(point.longitude) });
    // Le passager est sur place.
    jest.mocked(Location.getCurrentPositionAsync).mockResolvedValueOnce({
      coords: { ...point, accuracy: 8 },
    } as Location.LocationObject);
    jest.mocked(proposeStop).mockResolvedValue({} as Awaited<ReturnType<typeof proposeStop>>);
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
    await renderScreen(<ProposeStopScreen />);

    await fireEvent.changeText(
      screen.getByLabelText('Nom de l’arrêt (français)'),
      'Rejiche – École',
    );
    const submit = screen.getByRole('button', { name: 'Envoyer la proposition' });
    await waitFor(() => expect(submit.props.accessibilityState.disabled).toBe(false));
    await fireEvent.press(submit);

    await waitFor(() => expect(router.back).toHaveBeenCalledTimes(1));
    expect(alert).toHaveBeenCalledWith(
      'Merci !',
      'Ta proposition a bien été envoyée. Un modérateur la vérifiera avant qu’elle apparaisse sur la carte.',
    );
    // Le message d'abord, puis le retour à la carte.
    expect(alert.mock.invocationCallOrder[0]).toBeLessThan(
      jest.mocked(router.back).mock.invocationCallOrder[0] ?? 0,
    );
  });
});

describe('Je suis dans le bus', () => {
  it('l’information sur la localisation est mise en avant (texte normal, pas une légende grise)', async () => {
    jest.mocked(fetchLines).mockResolvedValue([line]);
    await renderScreen(<ShareScreen />);

    const disclosure = await screen.findByText(/BusLive utilise ta position/);
    const style = StyleSheet.flatten(disclosure.props.style);
    expect(style.color).toBe(lightColors.text);
    expect(style.fontSize).toBe(fontSizes.body);
  });
});
