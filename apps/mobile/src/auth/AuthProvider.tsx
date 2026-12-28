import type { LoginInput, RegisterInput, UserProfile } from '@buslive/shared';
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import * as authApi from '@/api/auth';
import { deleteAccount as deleteAccountRequest } from '@/api/me';
import { clearPersonalQueries } from '@/api/queryClient';
import { endLiveSession } from '@/live/api';
import { stopBackgroundUpdates } from '@/live/backgroundTask';
import { clearSharing, loadSharing } from '@/live/sharingStore';
import { unregisterThisDevice } from '@/notifications/push';

import { session } from './session';
import { loadRefreshToken } from './tokenStorage';

type AuthState =
  { status: 'restoring' } | { status: 'signedOut' } | { status: 'signedIn'; user: UserProfile };

interface AuthContextValue {
  state: AuthState;
  login: (input: LoginInput) => Promise<void>;
  register: (input: RegisterInput) => Promise<void>;
  logout: () => Promise<void>;
  /** Supprime le compte sur le serveur, puis oublie la session. */
  deleteAccount: (password: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ status: 'restoring' });
  const lastUserId = useRef<string | null>(null);

  useEffect(() => {
    const apply = (user: UserProfile | null) => {
      // Déconnexion, session expirée ou changement de compte : les favoris,
      // alertes et notifications du compte précédent ne doivent pas rester.
      if (!user || (lastUserId.current !== null && lastUserId.current !== user.id)) {
        clearPersonalQueries();
      }
      lastUserId.current = user?.id ?? null;
      setState(user ? { status: 'signedIn', user } : { status: 'signedOut' });
    };
    // Toute évolution de la session (y compris une expiration détectée par le
    // client API) met l'écran à jour.
    const unsubscribe = session.subscribe(apply);
    void session.restore().then(apply);
    return unsubscribe;
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      state,
      login: async (input) => session.start(await authApi.login(input)),
      register: async (input) => session.start(await authApi.register(input)),
      logout: async () => {
        // Avant d'oublier la session (il faut encore être connecté pour le faire).
        await stopLocalSharing(true);
        await unregisterThisDevice();
        const refreshToken = await loadRefreshToken();
        await session.clear();
        // Révocation côté serveur « au mieux » : hors ligne, on est quand même
        // déconnecté sur le téléphone, et le jeton expirera de lui-même.
        if (refreshToken) void authApi.logout(refreshToken).catch(() => undefined);
      },
      deleteAccount: async (password) => {
        // Le serveur supprime tout (sessions et téléphones compris) : il reste
        // seulement à oublier la session sur ce téléphone.
        await deleteAccountRequest(password);
        // Le serveur a clos le partage avec le compte : on libère seulement le GPS.
        await stopLocalSharing(false);
        await session.clear();
      },
    }),
    [state],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** Attente maximale de la clôture du partage sur le serveur à la déconnexion (ms). */
const END_SHARING_TIMEOUT_MS = 3000;

/**
 * Arrête le partage « Je suis dans le bus » de ce téléphone : localisation en
 * arrière-plan et partage enregistré. Le mode « app ouverte » est arrêté par
 * ShareProvider, qui réagit au passage à « déconnecté ».
 *
 * endOnServer : clôt aussi le partage sur le serveur (il faut encore être
 * connecté). « Au mieux » : hors ligne ou en erreur, on n'attend pas plus de
 * 3 s et le serveur le clora de lui-même (10 min sans position).
 */
async function stopLocalSharing(endOnServer: boolean): Promise<void> {
  const sharing = await loadSharing();
  if (!sharing) return;
  if (endOnServer) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([
      endLiveSession(sharing.sessionId).catch(() => undefined),
      new Promise((resolve) => {
        timer = setTimeout(resolve, END_SHARING_TIMEOUT_MS);
      }),
    ]);
    clearTimeout(timer);
  }
  await stopBackgroundUpdates();
  await clearSharing();
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth doit être utilisé dans <AuthProvider>.');
  return context;
}
