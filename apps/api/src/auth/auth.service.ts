import {
  type AuthResponse,
  hasMinRole,
  type LoginInput,
  type RegisterInput,
  type UserProfile,
} from '@buslive/shared';
import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';

import { RateLimitStore } from '../common/rate-limit/rate-limit.store';
import type { Env } from '../config/env.schema';
import { EmailVerificationService } from '../email-verification/email-verification.service';
import { Prisma, type User } from '../generated/prisma/client';
import { UsersService } from '../users/users.service';
import type { AccessTokenPayload } from './auth.types';
import { PasswordService } from './password.service';
import { type IssuedRefreshToken, RefreshTokenService } from './refresh-token.service';

/** Message unique pour un email inconnu OU un mauvais mot de passe. */
const INVALID_CREDENTIALS = 'Email ou mot de passe incorrect.';

/**
 * Échecs de connexion PAR COMPTE (en plus de la limite par adresse IP) : un
 * attaquant qui change d'IP ne peut essayer que 10 mots de passe par compte
 * toutes les 15 minutes. Compté aussi pour un email inconnu, pour ne pas
 * révéler quels comptes existent. Le compteur repart à zéro après un succès.
 */
const MAX_LOGIN_FAILURES = 10;
const LOGIN_FAILURE_WINDOW_MS = 15 * 60 * 1000;

@Injectable()
export class AuthService {
  private readonly accessTokenTtl: number;

  constructor(
    private readonly users: UsersService,
    private readonly passwords: PasswordService,
    private readonly refreshTokens: RefreshTokenService,
    private readonly jwt: JwtService,
    config: ConfigService<Env, true>,
    // Compteurs en mémoire, propres à AuthService (une seule instance de l'API).
    private readonly attempts: RateLimitStore,
    private readonly verification: EmailVerificationService,
  ) {
    this.accessTokenTtl = config.get('JWT_ACCESS_TTL_SECONDS', { infer: true });
  }

  async register(input: RegisterInput, userAgent?: string): Promise<AuthResponse> {
    if (await this.users.findByEmail(input.email)) {
      throw emailTaken();
    }

    const passwordHash = await this.passwords.hash(input.password);
    let user: User;
    try {
      user = await this.users.create({
        email: input.email,
        passwordHash,
        displayName: input.displayName,
        locale: input.locale,
      });
    } catch (error) {
      // Deux inscriptions simultanées avec le même email : la contrainte
      // d'unicité de la base tranche (code Prisma P2002).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw emailTaken();
      }
      throw error;
    }
    // Lien de confirmation de l'adresse (un échec d'envoi ne bloque pas l'inscription).
    await this.verification.sendWelcome(user);

    return this.buildAuthResponse(user, await this.refreshTokens.issue(user.id, userAgent));
  }

  async login(input: LoginInput, userAgent?: string): Promise<AuthResponse> {
    // L'email est déjà nettoyé et en minuscules (EmailSchema).
    const failureKey = `login-fail:${input.email}`;
    // Vérifié AVANT argon2 : un compte bloqué ne coûte aucun calcul.
    if (this.attempts.peek(failureKey) >= MAX_LOGIN_FAILURES) {
      throw new HttpException(
        'Trop d’essais pour ce compte. Réessaie dans 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.users.findByEmail(input.email);
    const valid = user
      ? await this.passwords.verify(user.passwordHash, input.password)
      : await this.passwords.verifyDummy(input.password);

    if (!user || !valid) {
      // La fenêtre de 15 min démarre au premier échec (fenêtre fixe).
      this.attempts.hit(failureKey, LOGIN_FAILURE_WINDOW_MS);
      throw new UnauthorizedException(INVALID_CREDENTIALS);
    }
    // Bon mot de passe : on oublie les échecs (même si le compte est suspendu,
    // la réponse ci-dessous ne dépend plus du mot de passe).
    this.attempts.reset(failureKey);
    checkNotSuspended(user);

    return this.buildAuthResponse(user, await this.refreshTokens.issue(user.id, userAgent));
  }

  async refresh(refreshToken: string, userAgent?: string): Promise<AuthResponse> {
    const rotated = await this.refreshTokens.rotate(refreshToken, userAgent);
    const user = await this.users.findById(rotated.userId);
    if (!user) {
      throw new UnauthorizedException('Session expirée ou invalide. Reconnecte-toi.');
    }
    checkNotSuspended(user);
    return this.buildAuthResponse(user, rotated);
  }

  /**
   * Connexion au tableau de bord web : seuls les modérateurs et administrateurs
   * reçoivent une session (un compte simple n'a rien à y faire).
   */
  async loginStaff(input: LoginInput, userAgent?: string): Promise<AuthResponse> {
    const response = await this.login(input, userAgent);
    if (!hasMinRole(response.user.role, 'MODERATOR')) {
      await this.refreshTokens.revokeSession(response.tokens.refreshToken);
      throw new ForbiddenException('Accès réservé aux modérateurs.');
    }
    return response;
  }

  /** Rafraîchissement web : le rôle est revérifié (il a pu être retiré entre-temps). */
  async refreshStaff(refreshToken: string, userAgent?: string): Promise<AuthResponse> {
    const response = await this.refresh(refreshToken, userAgent);
    if (!hasMinRole(response.user.role, 'MODERATOR')) {
      await this.refreshTokens.revokeSession(response.tokens.refreshToken);
      throw new ForbiddenException('Accès réservé aux modérateurs.');
    }
    return response;
  }

  logout(refreshToken: string): Promise<void> {
    return this.refreshTokens.revokeSession(refreshToken);
  }

  async me(userId: string): Promise<UserProfile> {
    const user = await this.users.findById(userId);
    if (!user) {
      // Compte supprimé alors que l'access token était encore valide.
      throw new UnauthorizedException('Compte introuvable.');
    }
    return this.users.toProfile(user);
  }

  private async buildAuthResponse(user: User, refresh: IssuedRefreshToken): Promise<AuthResponse> {
    const payload: AccessTokenPayload = { sub: user.id, role: user.role };
    return {
      user: this.users.toProfile(user),
      tokens: {
        accessToken: await this.jwt.signAsync(payload),
        accessTokenExpiresIn: this.accessTokenTtl,
        refreshToken: refresh.token,
        refreshTokenExpiresAt: refresh.expiresAt.toISOString(),
      },
    };
  }
}

/** Un compte suspendu par un modérateur ne peut plus se connecter. */
function checkNotSuspended(user: User): void {
  if (user.suspendedAt) {
    throw new ForbiddenException('Ce compte est suspendu. Contacte l’équipe BusLive.');
  }
}

function emailTaken(): ConflictException {
  return new ConflictException('Un compte existe déjà avec cet email.');
}
