import type { AuthResponse, LiveSession } from '@buslive/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import { useEffect } from 'react';

import { loadSharing, saveSharing, type SharingState } from '@/live/sharingStore';

import { AuthProvider, useAuth } from './AuthProvider';
import { session } from './session';

const API = 'http://api.test/api/v1';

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

const ended: LiveSession = {
  id: sharing.sessionId,
  lineId: sharing.lineId,
  directionId: sharing.directionId,
  status: 'ENDED',
  endReason: 'USER',
  startedAt: '2026-10-19T07:00:00.000Z',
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
/** Appels faits à l'API : « MÉTHODE /chemin ». */
const calls = () =>
  fetchMock.mock.calls.map(([url, init]) => `${init?.method} ${url.slice(API.length)}`);

let auth: ReturnType<typeof useAuth>;
/** Donne au test la valeur du contexte (transmise par un effet, après chaque rendu). */
function Probe({ onValue }: { onValue: (value: ReturnType<typeof useAuth>) => void }) {
  const value = useAuth();
  useEffect(() => {
    onValue(value);
  });
  return null;
}

/** AuthProvider avec une utilisatrice connectée qui partage sa position. */
async function renderSignedInWhileSharing() {
  await render(
    <AuthProvider>
      <Probe
        onValue={(value) => {
          auth = value;
        }}
      />
    </AuthProvider>,
  );
  await waitFor(() => expect(auth.state.status).toBe('signedOut'));
  await act(() => session.start(authResponse));
  expect(auth.state.status).toBe('signedIn');
  await saveSharing(sharing);
}

beforeEach(async () => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await AsyncStorage.clear();
  await session.clear();
  jest.mocked(Location.hasStartedLocationUpdatesAsync).mockResolvedValue(true);
});

describe('AuthProvider et partage en cours', () => {
  it('la déconnexion clôt le partage sur le serveur (encore connectée), arrête le GPS et l’oublie', async () => {
    fetchMock.mockImplementation(async (url) =>
      url.includes('/live/sessions/') ? jsonResponse(200, ended) : jsonResponse(204),
    );
    await renderSignedInWhileSharing();

    await act(() => auth.logout());

    const end = fetchMock.mock.calls.find(
      ([url]) => url === `${API}/live/sessions/${sharing.sessionId}`,
    );
    expect(end?.[1]?.method).toBe('DELETE');
    // Envoyé AVANT d'oublier la session : avec le jeton d'accès.
    expect((end?.[1]?.headers as Record<string, string>).Authorization).toBe('Bearer access-1');
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
    expect(await loadSharing()).toBeNull();
    expect(auth.state.status).toBe('signedOut');
  });

  it('hors ligne, la déconnexion arrête quand même le partage sur le téléphone', async () => {
    await renderSignedInWhileSharing();
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));

    await act(() => auth.logout());

    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
    expect(await loadSharing()).toBeNull();
    expect(auth.state.status).toBe('signedOut');
  });

  it('la suppression du compte arrête le partage sans le clore à part (le serveur s’en charge)', async () => {
    fetchMock.mockResolvedValue(jsonResponse(204));
    await renderSignedInWhileSharing();

    await act(() => auth.deleteAccount('mot-de-passe'));

    expect(calls()).toEqual(['DELETE /me']);
    expect(Location.stopLocationUpdatesAsync).toHaveBeenCalled();
    expect(await loadSharing()).toBeNull();
    expect(auth.state.status).toBe('signedOut');
  });
});
