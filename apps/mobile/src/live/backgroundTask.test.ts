import type { AuthResponse } from '@buslive/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';

import { session } from '@/auth/session';

import { LOCATION_TASK } from './backgroundTask';
import { loadSharing, saveSharing, type SharingState } from './sharingStore';

type TaskBody = { data?: { locations: Location.LocationObject[] }; error: unknown };

// La tâche est définie à l'import de backgroundTask.ts : on la retrouve dans la
// simulation d'expo-task-manager (jest.setup.cjs) pour l'exécuter nous-mêmes.
const runTask = jest
  .mocked(TaskManager.defineTask)
  .mock.calls.find(([name]) => name === LOCATION_TASK)?.[1] as unknown as (
  body: TaskBody,
) => Promise<void>;

const sharing: SharingState = {
  sessionId: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
  lineId: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
  directionId: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  lineCode: '10',
  lineColor: '#0E7490',
  headsignFr: 'vers Ksour Essef',
  headsignAr: 'نحو قصور الساف',
  mode: 'background',
};

const location: Location.LocationObject = {
  timestamp: Date.now(),
  coords: {
    latitude: 35.4978,
    longitude: 11.0473,
    accuracy: 8,
    altitude: null,
    altitudeAccuracy: null,
    heading: null,
    speed: null,
  },
};

const authResponse: AuthResponse = {
  user: {
    id: '7b0f2c4e-8f43-4d8a-9e0b-3c1a2b4d5e6f',
    email: 'ines@example.tn',
    displayName: 'Inès',
    role: 'USER',
    locale: 'fr',
    phone: null,
    notifyReportOutcome: true,
    emailVerified: true,
    deletedIfUnverified: false,
    createdAt: '2026-10-18T10:00:00.000Z',
  },
  tokens: {
    accessToken: 'access-1',
    accessTokenExpiresIn: 900,
    refreshToken: 'refresh-1',
    refreshTokenExpiresAt: '2026-11-17T10:00:00.000Z',
  },
};

/** Réponse HTTP simulée. */
function jsonResponse(status: number, body?: unknown): Response {
  return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
}

const fetchMock = jest.fn<Promise<Response>, [string, RequestInit?]>();

beforeEach(async () => {
  jest.clearAllMocks();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await AsyncStorage.clear();
  await session.clear();
  await saveSharing(sharing);
  // Une localisation en arrière-plan tourne (partage en cours).
  jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(true);
});

describe('tâche de localisation en arrière-plan', () => {
  it('est bien définie au chargement du fichier', () => {
    expect(runTask).toBeInstanceOf(Function);
  });

  it('déconnecté (401) : arrête le GPS et oublie le partage', async () => {
    // Pas de session : le client API répond 401 sans même appeler le serveur.
    await runTask({ data: { locations: [location] }, error: null });

    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
    expect(await loadSharing()).toBeNull();
  });

  it.each([403, 404])(
    'réponse %i du serveur : arrête le GPS et oublie le partage',
    async (code) => {
      await session.start(authResponse);
      fetchMock.mockResolvedValueOnce(jsonResponse(code, { message: 'Refusé' }));

      await runTask({ data: { locations: [location] }, error: null });

      expect(Location.stopLocationUpdatesAsync).toHaveBeenCalledWith(LOCATION_TASK);
      expect(await loadSharing()).toBeNull();
    },
  );

  it('réseau indisponible : le partage continue (envoi au prochain réveil)', async () => {
    await session.start(authResponse);
    fetchMock.mockRejectedValueOnce(new TypeError('Network request failed'));

    await runTask({ data: { locations: [location] }, error: null });

    expect(Location.stopLocationUpdatesAsync).not.toHaveBeenCalled();
    expect(await loadSharing()).toEqual(sharing);
  });
});
