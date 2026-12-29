// Parcours du compte qui n'avaient pas de test d'écran : la suppression du compte
// (Profil → Confidentialité, exigée par Google Play) et la connexion. Les cas
// importants seulement : ce qui part (ou non) vers l'API, et le message montré.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { router } from 'expo-router';
import i18n from 'i18next';
import type { ReactElement } from 'react';
import { initReactI18next } from 'react-i18next';
import { Alert, type AlertButton } from 'react-native';

import { ApiError, NetworkError } from '@/api/errors';
import { PrivacyCard } from '@/components/PrivacyCard';
import { resources } from '@/i18n';
import { ThemeProvider } from '@/theme/ThemeProvider';

import LoginScreen from '../app/auth/login';

// expo-router ne se charge pas sous Jest (publié en ESM seulement).
jest.mock('expo-router', () => ({
  router: { push: jest.fn(), back: jest.fn(), replace: jest.fn(), navigate: jest.fn() },
  Stack: { Screen: () => null },
}));

const signedIn = { status: 'signedIn', user: { id: 'u1', displayName: 'Passager', role: 'USER' } };
const mockAuth = {
  state: signedIn as { status: string },
  login: jest.fn(),
  deleteAccount: jest.fn(),
};
jest.mock('@/auth/AuthProvider', () => ({ useAuth: () => mockAuth }));

beforeAll(async () => {
  await i18n
    .use(initReactI18next)
    .init({ resources, lng: 'fr', interpolation: { escapeValue: false } });
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.state = signedIn;
  mockAuth.login.mockResolvedValue(undefined);
  mockAuth.deleteAccount.mockResolvedValue(undefined);
});

async function renderWithProviders(element: ReactElement) {
  const client = new QueryClient();
  await render(
    <QueryClientProvider client={client}>
      <ThemeProvider>{element}</ThemeProvider>
    </QueryClientProvider>,
  );
}

/** Boutons de la dernière boîte Alert.alert (pour « appuyer » dessus). */
function lastAlertButtons(alert: jest.SpyInstance): AlertButton[] {
  return (alert.mock.calls.at(-1)?.[2] ?? []) as AlertButton[];
}

describe('Suppression du compte (PrivacyCard)', () => {
  /** Ouvre le formulaire et tape le mot de passe ; renvoie le bouton de suppression. */
  async function openForm(password = 'mon-mot-de-passe') {
    await renderWithProviders(<PrivacyCard />);
    await fireEvent.press(screen.getByRole('button', { name: 'Supprimer mon compte' }));
    expect(screen.getByText(/C’est définitif\./)).toBeTruthy();
    if (password) await fireEvent.changeText(screen.getByLabelText('Mot de passe'), password);
    return screen.getByRole('button', { name: 'Supprimer mon compte' });
  }

  it('sans compte : aucun bouton de suppression', async () => {
    mockAuth.state = { status: 'signedOut' };
    await renderWithProviders(<PrivacyCard />);
    expect(screen.getByRole('button', { name: 'Politique de confidentialité' })).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Supprimer mon compte' })).toBeNull();
  });

  it('sans mot de passe, le bouton reste inactif', async () => {
    const button = await openForm('');
    expect(button.props.accessibilityState).toMatchObject({ disabled: true });
  });

  it('demande une confirmation : « Annuler » ne supprime rien', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await fireEvent.press(await openForm());
    expect(alert).toHaveBeenCalledWith(
      'Supprimer ton compte ?',
      'Cette action est définitive.',
      expect.any(Array),
    );
    lastAlertButtons(alert)
      .find((button) => button.style === 'cancel')
      ?.onPress?.();
    expect(mockAuth.deleteAccount).not.toHaveBeenCalled();
  });

  it('confirmée : supprime avec le mot de passe, prévient, revient au Profil', async () => {
    const alert = jest.spyOn(Alert, 'alert');
    await fireEvent.press(await openForm());
    lastAlertButtons(alert)
      .find((button) => button.style === 'destructive')
      ?.onPress?.();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith('/profile'));
    expect(mockAuth.deleteAccount).toHaveBeenCalledWith('mon-mot-de-passe');
    expect(alert).toHaveBeenLastCalledWith(
      'Compte supprimé',
      'Ton compte BusLive a été supprimé. Merci d’avoir aidé les autres passagers.',
    );
  });

  it.each([
    [new ApiError(403, 'Mot de passe incorrect'), 'Mot de passe incorrect.'],
    [new ApiError(409, 'Rôle'), /Un compte de modération ne peut pas être supprimé ici/],
    [new NetworkError(), 'Impossible de supprimer le compte. Réessaie.'],
  ])('échec (%s) : message clair, le compte reste', async (error, message) => {
    mockAuth.deleteAccount.mockRejectedValue(error);
    const alert = jest.spyOn(Alert, 'alert');
    await fireEvent.press(await openForm());
    lastAlertButtons(alert)
      .find((button) => button.style === 'destructive')
      ?.onPress?.();
    expect(await screen.findByText(message)).toBeTruthy();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe('Connexion', () => {
  async function submit(email: string, password: string) {
    await renderWithProviders(<LoginScreen />);
    await fireEvent.changeText(screen.getByLabelText('Adresse email'), email);
    await fireEvent.changeText(screen.getByLabelText('Mot de passe'), password);
    await fireEvent.press(screen.getByRole('button', { name: 'Se connecter' }));
  }

  it('email invalide : signalé sans appel à l’API', async () => {
    await submit('pas-un-email', 'secret');
    expect(await screen.findByText('Adresse email invalide.')).toBeTruthy();
    expect(mockAuth.login).not.toHaveBeenCalled();
  });

  it('identifiants valides : connexion, puis retour à l’écran précédent', async () => {
    await submit('passager@example.tn', 'secret');
    await waitFor(() => expect(router.back).toHaveBeenCalled());
    expect(mockAuth.login).toHaveBeenCalledWith({
      email: 'passager@example.tn',
      password: 'secret',
    });
  });

  it.each([
    [new ApiError(401, 'Identifiants invalides'), 'Email ou mot de passe incorrect.'],
    [new ApiError(429, 'Trop de requêtes'), 'Trop de tentatives. Réessaie dans quelques instants.'],
    // Compte suspendu : le message vient de l'app (traduit), pas du texte de l'API.
    [new ApiError(403, 'Forbidden'), 'Ce compte est suspendu. Contacte l’équipe BusLive.'],
    [new NetworkError(), 'Impossible de joindre le serveur. Vérifie ta connexion.'],
  ])('refus (%s) : message, on reste sur l’écran', async (error, message) => {
    mockAuth.login.mockRejectedValue(error);
    await submit('passager@example.tn', 'secret');
    expect(await screen.findByText(message)).toBeTruthy();
    expect(router.back).not.toHaveBeenCalled();
  });
});
