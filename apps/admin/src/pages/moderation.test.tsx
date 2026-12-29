// Actions de modération sans confirmation (un clic, écrites au journal par l'API) :
// décisions sur les signalements, déplacements d'arrêts et arrêts proposés. On
// vérifie la requête envoyée, les boutons proposés selon l'état, et que le
// message d'erreur de l'API (en français) est affiché tel quel.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({
  reports: vi.fn(),
  moderateReport: vi.fn(),
  stopMoves: vi.fn(),
  decideStopMove: vi.fn(),
  stopProposals: vi.fn(),
  reviewStopProposal: vi.fn(),
}));

vi.mock('../api/admin', () => ({ adminApi: api }));
// Leaflet n'est pas utile ici (et jsdom ne sait pas dessiner une carte).
vi.mock('../components/StopMap', () => ({ MAP_COLORS: {}, StopMap: () => null }));

const { ReportsPage } = await import('./ReportsPage');
const { StopsPage } = await import('./StopsPage');

const report = (overrides: Record<string, unknown> = {}) => ({
  id: 'r1',
  type: 'NOT_CAME',
  status: 'ACTIVE',
  hidden: false,
  delayMinutes: null,
  line: { code: '10' },
  direction: { headsignFr: 'vers Ksour Essef' },
  stop: { nameFr: 'Rejiche – Centre' },
  author: { displayName: 'Sami', trustScore: 12 },
  confirmations: 1,
  denials: 2,
  confirmWeight: 1,
  denyWeight: 2,
  createdAt: '2026-12-28T10:00:00.000Z',
  ...overrides,
});

function renderPage(page: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.reports.mockResolvedValue([report()]);
  api.moderateReport.mockResolvedValue(undefined);
  api.stopMoves.mockResolvedValue([]);
  api.stopProposals.mockResolvedValue([]);
  api.decideStopMove.mockResolvedValue(undefined);
  api.reviewStopProposal.mockResolvedValue(undefined);
});

describe('Signalements', () => {
  it('par défaut : la file « à examiner » (contestés ou cachés)', async () => {
    renderPage(<ReportsPage />);
    expect(await screen.findByText('Sami')).toBeTruthy();
    expect(api.reports).toHaveBeenCalledWith({ contested: true });
  });

  it.each([
    ['Confirmer', 'CONFIRM'],
    ['Démentir', 'REJECT'],
    ['Masquer', 'HIDE'],
  ])('« %s » envoie la décision %s', async (label, decision) => {
    renderPage(<ReportsPage />);
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(api.moderateReport).toHaveBeenCalledWith('r1', { decision }));
  });

  it('signalement déjà décidé et caché : ni confirmer, ni démentir, ni masquer', async () => {
    api.reports.mockResolvedValue([report({ status: 'CONFIRMED', hidden: true })]);
    renderPage(<ReportsPage />);
    expect(await screen.findByText('caché')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Confirmer' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Démentir' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Masquer' })).toBeNull();
  });

  it('auteur supprimé : affiché comme tel (jamais de nom inventé)', async () => {
    api.reports.mockResolvedValue([report({ author: null })]);
    renderPage(<ReportsPage />);
    expect(await screen.findByText('compte supprimé')).toBeTruthy();
  });

  it('changer de filtre recharge la liste avec le statut choisi', async () => {
    renderPage(<ReportsPage />);
    await screen.findByText('Sami');
    fireEvent.change(screen.getByRole('combobox', { name: 'Afficher' }), {
      target: { value: 'CONFIRMED' },
    });
    await waitFor(() => expect(api.reports).toHaveBeenCalledWith({ status: 'CONFIRMED' }));
  });

  it('refus de l’API : son message est affiché', async () => {
    api.moderateReport.mockRejectedValue(new Error('Ce signalement est déjà décidé.'));
    renderPage(<ReportsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Confirmer' }));
    expect((await screen.findByRole('alert')).textContent).toBe('Ce signalement est déjà décidé.');
  });
});

describe('Arrêts', () => {
  const stop = { id: 's1', nameFr: 'Rejiche – Centre', latitude: 35.47, longitude: 11.04 };

  it.each([
    ['Appliquer la nouvelle position', true],
    ['Classer sans suite', false],
  ])('déplacement : « %s »', async (label, apply) => {
    api.stopMoves.mockResolvedValue([
      {
        reportId: 'm1',
        stop,
        proposed: { latitude: 35.4712, longitude: 11.0411 },
        distanceMeters: 160,
        confirmations: 3,
        createdAt: '2026-12-28T10:00:00.000Z',
      },
    ]);
    renderPage(<StopsPage />);
    fireEvent.click(await screen.findByRole('button', { name: label }));
    await waitFor(() => expect(api.decideStopMove).toHaveBeenCalledWith('m1', apply));
  });

  describe('arrêt proposé', () => {
    const proposal = {
      id: 'p1',
      nameFr: 'Mahdia – Port',
      nameAr: 'المهدية',
      latitude: 35.5,
      longitude: 11.07,
      proposedBy: { displayName: 'Nour', trustScore: 30 },
      createdAt: '2026-12-28T10:00:00.000Z',
      lines: [{ id: 'l1', code: '10', color: '#FFC52E' }],
      nearestStop: { nameFr: 'Mahdia – Corniche', distanceMeters: 45 },
    };

    beforeEach(() => api.stopProposals.mockResolvedValue([proposal]));

    it('doublon possible signalé sous 80 m', async () => {
      renderPage(<StopsPage />);
      expect(await screen.findByText(/à 45 m — doublon possible/)).toBeTruthy();
    });

    it('approuver envoie les noms corrigés et la position', async () => {
      renderPage(<StopsPage />);
      const arabic = await screen.findByRole('textbox', { name: 'Nom (arabe)' });
      fireEvent.change(arabic, { target: { value: 'المهدية – الميناء' } });
      fireEvent.click(screen.getByRole('button', { name: 'Approuver' }));
      await waitFor(() =>
        expect(api.reviewStopProposal).toHaveBeenCalledWith('p1', {
          decision: 'APPROVE',
          nameFr: 'Mahdia – Port',
          nameAr: 'المهدية – الميناء',
          latitude: 35.5,
          longitude: 11.07,
        }),
      );
    });

    it('refuser n’envoie que la décision', async () => {
      renderPage(<StopsPage />);
      fireEvent.click(await screen.findByRole('button', { name: 'Refuser' }));
      await waitFor(() =>
        expect(api.reviewStopProposal).toHaveBeenCalledWith('p1', { decision: 'REJECT' }),
      );
    });
  });
});
