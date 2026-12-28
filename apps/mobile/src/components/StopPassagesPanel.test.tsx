import { type NearbyStop, type Report, type StopDepartures, tunisClock } from '@buslive/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { queryKeys } from '@/api/network';
import { AuthProvider } from '@/auth/AuthProvider';
import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { StopPassagesPanel } from './StopPassagesPanel';

// expo-router ne se charge pas sous Jest (dépendance publiée en ESM seulement) :
// seule la navigation impérative est utilisée par le panneau (étoile, cloche).
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));

const line = {
  id: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
  code: '10',
  color: '#0E7490',
  nameFr: 'Mahdia – Ksour Essef',
  nameAr: 'المهدية – قصور الساف',
};
const direction = {
  id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
  direction: 'OUTBOUND' as const,
  headsignFr: 'vers Ksour Essef',
  headsignAr: 'نحو قصور الساف',
};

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

/** Données de l'arrêt : un passage dans 30 min et un signalement encore valable. */
function departures(): StopDepartures {
  const now = new Date();
  const clock = tunisClock(now);
  const report: Report = {
    id: '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b',
    type: 'NOT_CAME',
    status: 'ACTIVE',
    line,
    direction,
    stop: { id: stop.id, nameFr: stop.nameFr, nameAr: stop.nameAr },
    serviceDate: null,
    scheduledMinutes: null,
    delayMinutes: null,
    confirmations: 0,
    denials: 0,
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + 60 * 60 * 1000).toISOString(),
    mine: false,
    myVote: null,
  };
  return {
    stopId: stop.id,
    generatedAt: now.toISOString(),
    liveArrivals: [],
    reports: [report],
    passages: [{ line, direction, serviceDate: clock.isoDate, passingMinutes: clock.minutes + 30 }],
  };
}

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

async function renderPanel(onClose = jest.fn()) {
  // Données déjà en cache (comme hors ligne) : aucun appel réseau pendant le test.
  const client = new QueryClient({
    // gcTime infini : pas de minuteur de nettoyage du cache qui empêcherait Jest de s'arrêter.
    defaultOptions: { queries: { staleTime: Infinity, gcTime: Infinity } },
  });
  client.setQueryData(queryKeys.stopDepartures(stop.id), departures());
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <AuthProvider>
          <StopPassagesPanel stop={stop} onClose={onClose} />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
  return onClose;
}

describe('StopPassagesPanel', () => {
  it('affiche les départs, et replie les signalements par défaut', async () => {
    await renderPanel();
    expect(screen.getByText('vers Ksour Essef')).toBeTruthy();
    const toggle = screen.getByRole('button', { name: 'Signalements : 1' });
    expect(toggle.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryByText('Pas venu')).toBeNull();
  });

  it('déplie les signalements d’un appui, sous les départs', async () => {
    await renderPanel();
    await fireEvent.press(screen.getByRole('button', { name: 'Signalements : 1' }));

    expect(
      screen.getByRole('button', { name: 'Signalements : 1' }).props.accessibilityState,
    ).toMatchObject({
      expanded: true,
    });
    // Ordre d'affichage : le départ avant le signalement.
    const texts = screen.getAllByText(/./);
    const departure = texts.indexOf(screen.getByText('vers Ksour Essef'));
    const report = texts.indexOf(screen.getByText('Pas venu'));
    expect(departure).toBeGreaterThanOrEqual(0);
    expect(report).toBeGreaterThan(departure);

    // Un second appui replie.
    await fireEvent.press(screen.getByRole('button', { name: 'Signalements : 1' }));
    expect(screen.queryByText('Pas venu')).toBeNull();
  });

  it('« Fermer » ferme le panneau', async () => {
    const onClose = await renderPanel();
    await fireEvent.press(screen.getByRole('button', { name: 'Fermer' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
