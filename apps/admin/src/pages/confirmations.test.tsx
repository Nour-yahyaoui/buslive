// Confirmations avant les actions lourdes de l'admin (rôle, suspension, annulation
// d'un trajet, ouverture d'un gouvernorat, archivage d'une station) : annulée, rien
// n'est envoyé à l'API ; acceptée, l'action part avec les bons paramètres.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { confirmMessages } from '../lib/confirm';

/** Une requête qui ne répond jamais (chargement en cours). */
const never = () => new Promise<never>(() => undefined);

const api = vi.hoisted(() => ({
  users: vi.fn(),
  suspend: vi.fn(),
  changeRole: vi.fn(),
  rideFlags: vi.fn(),
  resolveRideFlags: vi.fn(),
  governorates: vi.fn(),
  setGovernorate: vi.fn(),
  louageStations: vi.fn(),
  archiveLouageStation: vi.fn(),
}));

vi.mock('../api/admin', () => ({
  adminApi: { ...api, stops: () => never(), localities: () => never() },
}));
vi.mock('../auth/AuthProvider', () => ({
  useAuth: () => ({
    can: () => true,
    state: { status: 'signedIn', user: { id: 'moi', role: 'ADMIN' } },
  }),
}));
// Leaflet n'est pas utile ici (et jsdom ne sait pas dessiner une carte).
vi.mock('../components/StopMap', () => ({ MAP_COLORS: {}, StopMap: () => null }));

const { NetworkPage } = await import('./NetworkPage');
const { RidesPage } = await import('./RidesPage');
const { UsersPage } = await import('./UsersPage');

const account = (overrides: Record<string, unknown> = {}) => ({
  id: 'u1',
  displayName: 'Sami',
  email: 'sami@exemple.tn',
  role: 'USER',
  suspendedAt: null,
  trustScore: 10,
  reports: 0,
  rideOffers: 0,
  hasPhone: false,
  emailVerified: true,
  createdAt: '2026-12-01T10:00:00.000Z',
  ...overrides,
});

function renderPage(page: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

/** Réponse de la boîte de confirmation (et le message affiché). */
function answerConfirm(accepted: boolean) {
  return vi.spyOn(window, 'confirm').mockReturnValue(accepted);
}

beforeEach(() => {
  vi.clearAllMocks();
  api.users.mockResolvedValue([account()]);
  api.suspend.mockResolvedValue(undefined);
  api.changeRole.mockResolvedValue(undefined);
  api.resolveRideFlags.mockResolvedValue(undefined);
  api.setGovernorate.mockResolvedValue(undefined);
  api.archiveLouageStation.mockResolvedValue(undefined);
});

describe('Comptes', () => {
  it('changement de rôle annulé : rien n’est envoyé, le menu garde le rôle actuel', async () => {
    const confirm = answerConfirm(false);
    renderPage(<UsersPage />);
    const select = await screen.findByRole('combobox', { name: 'Rôle de Sami' });
    fireEvent.change(select, { target: { value: 'MODERATOR' } });
    expect(confirm).toHaveBeenCalledWith(confirmMessages.roleChange('Sami', 'USER', 'MODERATOR'));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/Utilisateur → Modérateur/);
    expect(api.changeRole).not.toHaveBeenCalled();
    expect(select).toHaveProperty('value', 'USER');
  });

  it('changement de rôle confirmé : envoyé', async () => {
    answerConfirm(true);
    renderPage(<UsersPage />);
    const select = await screen.findByRole('combobox', { name: 'Rôle de Sami' });
    fireEvent.change(select, { target: { value: 'MODERATOR' } });
    await waitFor(() => expect(api.changeRole).toHaveBeenCalledWith('u1', 'MODERATOR'));
  });

  it('suspension : seulement après confirmation', async () => {
    const confirm = answerConfirm(false);
    renderPage(<UsersPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Suspendre' }));
    expect(confirm).toHaveBeenCalledWith(confirmMessages.suspend('Sami'));
    expect(api.suspend).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Suspendre' }));
    await waitFor(() => expect(api.suspend).toHaveBeenCalledWith('u1', true));
  });

  it('réactivation : sans confirmation (elle rend l’accès)', async () => {
    api.users.mockResolvedValue([account({ suspendedAt: '2026-12-20T10:00:00.000Z' })]);
    const confirm = answerConfirm(false);
    renderPage(<UsersPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Réactiver' }));
    await waitFor(() => expect(api.suspend).toHaveBeenCalledWith('u1', false));
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('Covoiturage', () => {
  beforeEach(() => {
    api.rideFlags.mockResolvedValue([
      {
        offerId: 'o1',
        from: { nameFr: 'Mahdia' },
        to: { nameFr: 'Sousse' },
        departureAt: '2026-12-30T07:30:00.000Z',
        driver: { displayName: 'Nour', trustScore: 5 },
        total: 2,
        flags: [{ reason: 'FAKE', count: 2 }],
        status: 'ACTIVE',
      },
    ]);
  });

  it('annuler le trajet : seulement après confirmation (les passagers sont prévenus)', async () => {
    const confirm = answerConfirm(false);
    renderPage(<RidesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Annuler le trajet' }));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/Mahdia → Sousse[\s\S]*définitive/);
    expect(api.resolveRideFlags).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Annuler le trajet' }));
    await waitFor(() =>
      expect(api.resolveRideFlags).toHaveBeenCalledWith('o1', { action: 'CANCEL' }),
    );
  });

  it('classer : en un clic', async () => {
    const confirm = answerConfirm(false);
    renderPage(<RidesPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Classer' }));
    await waitFor(() =>
      expect(api.resolveRideFlags).toHaveBeenCalledWith('o1', { action: 'DISMISS' }),
    );
    expect(confirm).not.toHaveBeenCalled();
  });
});

describe('Réseau', () => {
  beforeEach(() => {
    api.governorates.mockResolvedValue([
      { code: 'TN-53', nameFr: 'Mahdia', nameAr: 'المهدية', isActive: true, lines: 3, stops: 40 },
      { code: 'TN-51', nameFr: 'Sousse', nameAr: 'سوسة', isActive: false, lines: 2, stops: 12 },
    ]);
    api.louageStations.mockResolvedValue([
      { id: 's1', code: 'LMAH', nameFr: 'Station de Mahdia', routes: [], status: 'ACTIVE' },
    ]);
  });

  it('ouvrir un gouvernorat : annulé, la case reste décochée et rien n’est envoyé', async () => {
    const confirm = answerConfirm(false);
    renderPage(<NetworkPage />);
    const sousse = await screen.findByRole('checkbox', { name: /Sousse/ });
    fireEvent.click(sousse);
    expect(confirm).toHaveBeenCalledWith(confirmMessages.governorate('Sousse', true, 2, 12));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/2 ligne\(s\) et 12 arrêt\(s\)/);
    expect(api.setGovernorate).not.toHaveBeenCalled();
    expect(sousse).toHaveProperty('checked', false);
  });

  it('fermer un gouvernorat : confirmé, envoyé', async () => {
    const confirm = answerConfirm(true);
    renderPage(<NetworkPage />);
    fireEvent.click(await screen.findByRole('checkbox', { name: /Mahdia/ }));
    expect(confirm.mock.calls[0]?.[0]).toMatch(/^Fermer Mahdia/);
    await waitFor(() => expect(api.setGovernorate).toHaveBeenCalledWith('TN-53', false));
  });

  it('archiver une station : seulement après confirmation', async () => {
    const confirm = answerConfirm(false);
    renderPage(<NetworkPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Archiver' }));
    expect(confirm).toHaveBeenCalledWith(confirmMessages.archiveStation('Station de Mahdia'));
    expect(api.archiveLouageStation).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Archiver' }));
    await waitFor(() => expect(api.archiveLouageStation).toHaveBeenCalled());
    expect(api.archiveLouageStation.mock.calls[0]?.[0]).toBe('s1');
  });
});
