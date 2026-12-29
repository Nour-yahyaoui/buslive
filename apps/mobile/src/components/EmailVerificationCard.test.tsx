import type { UserProfile } from '@buslive/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen } from '@testing-library/react-native';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import { ApiError, NetworkError } from '@/api/errors';
import { fetchProfile, resendVerificationEmail } from '@/api/me';
import { session } from '@/auth/session';
import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';

import { EmailVerificationCard } from './EmailVerificationCard';

jest.mock('@/api/me', () => ({
  fetchProfile: jest.fn(),
  resendVerificationEmail: jest.fn(),
}));
jest.mock('@/auth/session', () => ({ session: { updateProfile: jest.fn(async () => undefined) } }));

const user: UserProfile = {
  id: '0b6a3c1e-5d4f-4a2b-8c9d-1e2f3a4b5c6d',
  email: 'passager@example.tn',
  displayName: 'Passager',
  role: 'USER',
  locale: 'fr',
  phone: null,
  notifyReportOutcome: true,
  emailVerified: false,
  deletionFrom: null,
  createdAt: '2026-12-28T10:00:00.000Z',
};

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

beforeEach(() => jest.clearAllMocks());

async function renderCard(profile: UserProfile = user) {
  const client = new QueryClient({
    defaultOptions: { queries: { gcTime: Infinity }, mutations: { gcTime: Infinity } },
  });
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>
        <EmailVerificationCard user={profile} />
      </ThemeProvider>
    </QueryClientProvider>,
  );
}

describe('EmailVerificationCard', () => {
  it('explique pourquoi confirmer, avec l’adresse', async () => {
    await renderCard();
    expect(screen.getByText('Confirme ton adresse email')).toBeTruthy();
    expect(screen.getByText(/passager@example\.tn/)).toBeTruthy();
  });

  it('suppression automatique désactivée (par défaut) : aucune suppression annoncée', async () => {
    await renderCard();
    expect(screen.getByText(/tes signalements comptent moins/)).toBeTruthy();
    expect(screen.queryByText(/supprimé/)).toBeNull();
  });

  it('suppression automatique activée : la date annoncée par email est rappelée (heure de Tunis)', async () => {
    await renderCard({ ...user, deletionFrom: '2027-01-27T10:00:00.000Z' });
    expect(screen.getByText(/le compte sera supprimé à partir du 27\/01\/2027/)).toBeTruthy();
  });

  it('« Renvoyer l’email » : confirmation à l’écran', async () => {
    jest.mocked(resendVerificationEmail).mockResolvedValue(undefined);
    await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'Renvoyer l’email' }));
    expect(resendVerificationEmail).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(/Email envoyé/)).toBeTruthy();
  });

  it('trop de demandes (429) : message dédié', async () => {
    jest.mocked(resendVerificationEmail).mockRejectedValue(new ApiError(429, 'Trop'));
    await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'Renvoyer l’email' }));
    expect(await screen.findByText(/Réessaie dans une heure/)).toBeTruthy();
  });

  it('autre erreur : message d’erreur', async () => {
    jest.mocked(resendVerificationEmail).mockRejectedValue(new NetworkError());
    await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'Renvoyer l’email' }));
    expect(
      await screen.findByText('Impossible d’envoyer l’email. Réessaie plus tard.'),
    ).toBeTruthy();
  });

  it('« J’ai confirmé » : profil relu et mis à jour (l’encart disparaît)', async () => {
    const verified = { ...user, emailVerified: true };
    jest.mocked(fetchProfile).mockResolvedValue(verified);
    await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'J’ai confirmé mon adresse' }));
    expect(session.updateProfile).toHaveBeenCalledWith(verified);
  });

  it('« J’ai confirmé » alors que ce n’est pas le cas : message', async () => {
    jest.mocked(fetchProfile).mockResolvedValue(user);
    await renderCard();
    await fireEvent.press(screen.getByRole('button', { name: 'J’ai confirmé mon adresse' }));
    expect(await screen.findByText(/pas encore confirmée/)).toBeTruthy();
  });
});
