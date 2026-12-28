import { SetMetadata } from '@nestjs/common';

export const RATE_LIMIT_KEY = 'rateLimit';

export interface RateLimitOverride {
  /** Nombre de requêtes autorisées par fenêtre (défaut : RATE_LIMIT_MAX). */
  max?: number;
  /** Durée de la fenêtre en secondes (défaut : RATE_LIMIT_WINDOW_SECONDS). */
  windowSeconds?: number;
  /**
   * Qui compte-t-on ?
   * - 'auto' (défaut) : l'utilisateur s'il est connecté, sinon l'adresse IP ;
   * - 'ip' : toujours l'adresse IP. Pour les routes publiques de connexion et
   *   d'inscription : sinon, chaque requête envoyée avec le jeton d'un autre
   *   compte aurait un compteur neuf, et la limite ne servirait à rien.
   */
  by?: 'auto' | 'ip';
}

/**
 * Limite le nombre de requêtes sur une route (par utilisateur ou par adresse IP) :
 *   @RateLimit()                              → valeurs par défaut du .env
 *   @RateLimit({ max: 20, windowSeconds: 60 }) → valeurs propres à la route
 *   @RateLimit({ by: 'ip' })                  → toujours par adresse IP
 */
export const RateLimit = (override: RateLimitOverride = {}) =>
  SetMetadata(RATE_LIMIT_KEY, override);
