// Accessibilité de l'admin : ce qu'un lecteur d'écran annonce (noms des
// colonnes et des cases à cocher) et la navigation au clavier (focus visible).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import type { AdminReport } from '@buslive/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import type { ReactElement } from 'react';
import { describe, expect, it, vi } from 'vitest';

/** Une requête qui ne répond jamais (chargement en cours). */
const never = () => new Promise<never>(() => undefined);

const report = {
  id: '5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b',
  type: 'NOT_CAME',
  status: 'ACTIVE',
  hidden: false,
  delayMinutes: null,
  line: { code: '10' },
  direction: { headsignFr: 'vers Ksour Essef' },
  stop: { nameFr: 'Rejiche – Centre' },
  author: null,
  confirmations: 1,
  denials: 1,
  confirmWeight: 1,
  denyWeight: 1,
  createdAt: '2026-12-28T10:00:00.000Z',
} as unknown as AdminReport;

vi.mock('../api/admin', () => ({
  adminApi: {
    users: never,
    rideFlags: never,
    reports: async () => [report],
    governorates: async () => [
      { code: 'TN-53', nameFr: 'Mahdia', nameAr: 'المهدية', isActive: true, lines: 3, stops: 40 },
      { code: 'TN-51', nameFr: 'Sousse', nameAr: 'سوسة', isActive: false, lines: 0, stops: 0 },
    ],
    stops: never,
    louageStations: never,
    localities: never,
  },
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
const { ReportsPage } = await import('./ReportsPage');
const { RidesPage } = await import('./RidesPage');
const { UsersPage } = await import('./UsersPage');

function renderPage(page: ReactElement) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}>{page}</QueryClientProvider>);
}

describe('tableaux', () => {
  it.each([
    ['Signalements', <ReportsPage key="reports" />],
    ['Covoiturage', <RidesPage key="rides" />],
    ['Comptes', <UsersPage key="users" />],
  ])('%s : la colonne des boutons a un nom (« Actions »)', async (_name, page) => {
    renderPage(page);
    expect(await screen.findByRole('columnheader', { name: 'Actions' })).toBeTruthy();
  });
});

describe('Réseau', () => {
  it('chaque case « ouvert » porte le nom de son gouvernorat', async () => {
    renderPage(<NetworkPage />);
    const mahdia = await screen.findByRole('checkbox', { name: /Mahdia/ });
    expect(mahdia).toHaveProperty('checked', true);
    expect(screen.getByRole('checkbox', { name: /Sousse/ })).toHaveProperty('checked', false);
  });
});

describe('navigation au clavier', () => {
  it('l’élément qui a le focus clavier est entouré (contour visible)', () => {
    // Lu sur le disque : Vitest remplace les fichiers CSS importés par un texte vide.
    // (Vitest se lance depuis apps/admin, même via « pnpm test » à la racine.)
    const styles = readFileSync(resolve(process.cwd(), 'src/styles.css'), 'utf8');
    expect(styles).toMatch(/:focus-visible\s*\{[^}]*outline:[^}]*solid/);
  });
});
