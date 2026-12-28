import type { Report } from '@buslive/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react-native';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { NetworkError } from '@/api/errors';
import { fetchLineReports } from '@/api/reports';
import { AuthProvider } from '@/auth/AuthProvider';
import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { LineReportsSection } from './LineReportsSection';

// Pas de Socket.io dans les tests : les mises à jour en direct sont coupées.
jest.mock('@/reports/useReportUpdates', () => ({ useReportUpdates: () => undefined }));
jest.mock('@/api/reports', () => ({ fetchLineReports: jest.fn() }));

const lineId = '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d';

function report(): Report {
  const now = Date.now();
  return {
    id: '3e4f5a6b-7c8d-4e9f-8a1b-2c3d4e5f6a7b',
    type: 'NOT_CAME',
    status: 'ACTIVE',
    line: { id: lineId, code: '10', color: '#0E7490', nameFr: 'Mahdia', nameAr: 'المهدية' },
    direction: {
      id: '1c2d3e4f-5a6b-4c7d-8e9f-0a1b2c3d4e5f',
      direction: 'OUTBOUND',
      headsignFr: 'vers Ksour Essef',
      headsignAr: 'نحو قصور الساف',
    },
    stop: { id: '2d3e4f5a-6b7c-4d8e-9f0a-1b2c3d4e5f6a', nameFr: 'Rejiche', nameAr: 'رجيش' },
    serviceDate: null,
    scheduledMinutes: null,
    delayMinutes: null,
    confirmations: 0,
    denials: 0,
    createdAt: new Date(now).toISOString(),
    expiresAt: new Date(now + 60 * 60 * 1000).toISOString(),
    mine: false,
    myVote: null,
  };
}

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

beforeEach(() => jest.mocked(fetchLineReports).mockReset());

async function renderSection() {
  const client = new QueryClient({
    // Pas de nouvel essai (l'erreur s'affiche tout de suite) ; gcTime infini : pas de minuteur.
    defaultOptions: { queries: { retry: false, gcTime: Infinity } },
  });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <AuthProvider>
          <LineReportsSection lineId={lineId} />
        </AuthProvider>
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('LineReportsSection', () => {
  it('affiche un indicateur pendant le chargement, pas « aucun signalement »', async () => {
    jest.mocked(fetchLineReports).mockReturnValue(new Promise(() => undefined));
    await renderSection();
    expect(screen.getByLabelText('Chargement…')).toBeTruthy();
    expect(screen.queryByText('Aucun signalement en cours.')).toBeNull();
  });

  it('signale une erreur de chargement au lieu de « aucun signalement »', async () => {
    jest.mocked(fetchLineReports).mockRejectedValue(new NetworkError());
    await renderSection();
    expect(await screen.findByText('Impossible de charger les signalements.')).toBeTruthy();
    expect(screen.queryByText('Aucun signalement en cours.')).toBeNull();
  });

  it('liste vide : « aucun signalement »', async () => {
    jest.mocked(fetchLineReports).mockResolvedValue([]);
    await renderSection();
    expect(await screen.findByText('Aucun signalement en cours.')).toBeTruthy();
  });

  it('affiche les signalements en cours', async () => {
    jest.mocked(fetchLineReports).mockResolvedValue([report()]);
    await renderSection();
    expect(await screen.findByText('Pas venu')).toBeTruthy();
    expect(screen.queryByText('Aucun signalement en cours.')).toBeNull();
  });
});
