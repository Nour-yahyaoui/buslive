import type { AuthResponse, DirectionSummary, LineSummary, LiveSession } from '@buslive/shared';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, render, waitFor } from '@testing-library/react-native';
import * as Location from 'expo-location';
import i18n from 'i18next';
import { useEffect } from 'react';
import { initReactI18next } from 'react-i18next';

import { AuthProvider } from '@/auth/AuthProvider';
import { session } from '@/auth/session';
import { resources } from '@/i18n';

import { ShareProvider, useShare } from './ShareProvider';
import { loadSharing } from './sharingStore';

const direction: DirectionSummary = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  direction: 'OUTBOUND',
  headsignFr: 'vers Ksour Essef',
  headsignAr: 'نحو قصور الساف',
};
const line: LineSummary = {
  id: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
  code: '10',
  nameFr: 'Mahdia – Ksour Essef',
  nameAr: 'المهدية – قصور الساف',
  type: 'INTERCITY',
  color: '#0E7490',
  governorateCode: 'TN-53',
  operator: null,
  directions: [direction],
};

const started: LiveSession = {
  id: '5a6b7c8d-9e0f-4a1b-8c2d-3e4f5a6b7c8d',
  lineId: line.id,
  directionId: direction.id,
  status: 'ACTIVE',
  endReason: null,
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

let share: ReturnType<typeof useShare>;
/** Donne au test la valeur du contexte (transmise par un effet, après chaque rendu). */
function Probe({ onValue }: { onValue: (value: ReturnType<typeof useShare>) => void }) {
  const value = useShare();
  useEffect(() => {
    onValue(value);
  });
  return null;
}

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

beforeEach(async () => {
  jest.clearAllMocks();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  await AsyncStorage.clear();
  await session.clear();
});

describe('ShareProvider', () => {
  it('session expirée pendant un partage « app ouverte » : le suivi s’arrête', async () => {
    // Permission « Toujours » refusée : partage en mode « app ouverte », suivi par ShareProvider.
    jest.mocked(Location.requestBackgroundPermissionsAsync).mockResolvedValueOnce({
      status: 'denied',
    } as Location.LocationPermissionResponse);
    const remove = jest.fn();
    jest.mocked(Location.watchPositionAsync).mockResolvedValueOnce({ remove });
    fetchMock.mockResolvedValue(jsonResponse(201, started));

    await render(
      <AuthProvider>
        <ShareProvider>
          <Probe
            onValue={(value) => {
              share = value;
            }}
          />
        </ShareProvider>
      </AuthProvider>,
    );
    await act(() => session.start(authResponse));
    await act(() => share.start(line, direction));
    expect(share.status.kind).toBe('sharing');
    expect(await loadSharing()).toMatchObject({ sessionId: started.id, mode: 'foreground' });

    // La session expire (refresh refusé, ou déconnexion) : l'app passe « déconnectée ».
    await act(() => session.clear());

    await waitFor(() => expect(share.status.kind).toBe('idle'));
    expect(remove).toHaveBeenCalledTimes(1);
    expect(await loadSharing()).toBeNull();
  });
});
