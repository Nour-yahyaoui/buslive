import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { Injectable, Logger, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import type { RefreshToken } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

const MS_PER_DAY = 24 * 60 * 60 * 1000;
/** Longueur maximale conservée pour l'en-tête User-Agent (informatif). */
const USER_AGENT_MAX_LENGTH = 255;
/**
 * Fenêtre de grâce après une rotation : un ancien jeton rejoué dans ce délai
 * n'est pas traité comme un vol. Cas réel : la réponse du /auth/refresh s'est
 * perdue (réseau mobile) et l'app renvoie le même jeton.
 */
const REUSE_GRACE_MS = 30_000;

export interface IssuedRefreshToken {
  /** Jeton en clair : renvoyé au client, JAMAIS stocké. */
  token: string;
  expiresAt: Date;
}

export interface RotatedRefreshToken extends IssuedRefreshToken {
  userId: string;
}

/** Erreur interne : le jeton a été utilisé par une autre requête entre-temps. */
class ConcurrentRotationError extends Error {}

/**
 * Gestion des refresh tokens :
 * - jeton opaque de 256 bits aléatoires ; seule son empreinte SHA-256 est en base
 *   (un hachage lent comme argon2 est inutile : le jeton n'est pas devinable) ;
 * - rotation à chaque utilisation ;
 * - détection de réutilisation : un jeton déjà remplacé qui revient signale un vol
 *   probable, toute sa famille (la session) est révoquée ;
 * - sauf dans les 30 s qui suivent sa rotation (REUSE_GRACE_MS), si son successeur
 *   est encore actif : le successeur est alors révoqué et remplacé par un nouveau
 *   jeton de la même famille. Un seul des deux jetons reste donc utilisable.
 */
@Injectable()
export class RefreshTokenService {
  private readonly logger = new Logger(RefreshTokenService.name);
  private readonly ttlMs: number;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.ttlMs = config.get('REFRESH_TOKEN_TTL_DAYS', { infer: true }) * MS_PER_DAY;
  }

  /** Crée le premier jeton d'une nouvelle session (nouvelle famille). */
  async issue(userId: string, userAgent?: string): Promise<IssuedRefreshToken> {
    const { token, tokenHash } = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    await this.prisma.refreshToken.create({
      data: {
        userId,
        tokenHash,
        familyId: randomUUID(),
        expiresAt,
        userAgent: truncate(userAgent),
      },
    });
    return { token, expiresAt };
  }

  /** Échange un jeton valide contre un nouveau ; lève 401 sinon. */
  async rotate(rawToken: string, userAgent?: string): Promise<RotatedRefreshToken> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
    });
    if (!existing) throw invalidToken();

    if (existing.revokedAt) {
      if (await this.isGraceReuse(existing)) return this.replaceSuccessor(existing, userAgent);
      // Jeton déjà utilisé ou révoqué qui revient : vol probable.
      return this.rejectReuse(existing);
    }

    if (existing.expiresAt <= new Date()) throw invalidToken();

    const { token, tokenHash } = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    try {
      await this.prisma.$transaction(async (tx) => {
        const created = await tx.refreshToken.create({
          data: {
            userId: existing.userId,
            tokenHash,
            familyId: existing.familyId,
            expiresAt,
            userAgent: truncate(userAgent),
          },
        });
        // Mise à jour conditionnelle (revokedAt encore nul) : si deux requêtes
        // utilisent le même jeton en même temps, une seule gagne.
        const { count } = await tx.refreshToken.updateMany({
          where: { id: existing.id, revokedAt: null },
          data: { revokedAt: new Date(), replacedById: created.id },
        });
        if (count !== 1) throw new ConcurrentRotationError();
      });
    } catch (error) {
      if (error instanceof ConcurrentRotationError) {
        // La transaction a été annulée : une autre requête vient d'utiliser ce
        // jeton. Relu, il est maintenant remplacé : même logique qu'un rejeu.
        const current = await this.prisma.refreshToken.findUnique({ where: { id: existing.id } });
        if (current && (await this.isGraceReuse(current))) {
          return this.replaceSuccessor(current, userAgent);
        }
        return this.rejectReuse(existing);
      }
      throw error;
    }

    return { userId: existing.userId, token, expiresAt };
  }

  /**
   * Rejeu toléré ? Seulement pour un jeton REMPLACÉ par une rotation (un jeton
   * révoqué par une déconnexion ou une suspension n'a pas de successeur : jamais
   * de grâce), depuis 30 s au plus, et dont le successeur est encore actif (si la
   * session a été fermée depuis, l'ancien jeton ne doit pas la rouvrir).
   */
  private async isGraceReuse(token: RefreshToken): Promise<boolean> {
    if (!token.replacedById || !token.revokedAt) return false;
    if (Date.now() - token.revokedAt.getTime() > REUSE_GRACE_MS) return false;
    const successor = await this.prisma.refreshToken.findUnique({
      where: { id: token.replacedById },
      select: { revokedAt: true },
    });
    return successor !== null && successor.revokedAt === null;
  }

  /**
   * Remplace le successeur d'un jeton rejoué pendant la fenêtre de grâce : le
   * successeur est révoqué et un nouveau jeton est créé dans la même famille.
   * La révocation est conditionnelle (successeur encore actif) : si deux rejeux
   * arrivent en même temps, un seul obtient un jeton, l'autre est traité comme
   * une réutilisation. Le lien « remplacé par » de l'ancien jeton n'est pas mis à
   * jour : la grâce ne sert qu'une fois par jeton.
   */
  private async replaceSuccessor(
    existing: RefreshToken,
    userAgent?: string,
  ): Promise<RotatedRefreshToken> {
    const { token, tokenHash } = generateToken();
    const expiresAt = new Date(Date.now() + this.ttlMs);
    const replaced = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.refreshToken.updateMany({
        where: { id: existing.replacedById!, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (count !== 1) return false;
      await tx.refreshToken.create({
        data: {
          userId: existing.userId,
          tokenHash,
          familyId: existing.familyId,
          expiresAt,
          userAgent: truncate(userAgent),
        },
      });
      return true;
    });
    if (!replaced) return this.rejectReuse(existing);
    return { userId: existing.userId, token, expiresAt };
  }

  /** Réutilisation d'un jeton : toute la session (famille) est révoquée, 401. */
  private async rejectReuse(existing: RefreshToken): Promise<never> {
    await this.revokeFamily(existing.familyId);
    this.logger.warn(
      `Réutilisation d'un refresh token détectée (utilisateur ${existing.userId}) : session révoquée.`,
    );
    throw invalidToken();
  }

  /** Révoque la session liée à ce jeton (déconnexion). Silencieux si le jeton est inconnu. */
  async revokeSession(rawToken: string): Promise<void> {
    const existing = await this.prisma.refreshToken.findUnique({
      where: { tokenHash: hashToken(rawToken) },
      select: { familyId: true },
    });
    if (existing) await this.revokeFamily(existing.familyId);
  }

  /** Révoque TOUTES les sessions d'un utilisateur (compte suspendu). */
  async revokeAllForUser(userId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private async revokeFamily(familyId: string): Promise<void> {
    await this.prisma.refreshToken.updateMany({
      where: { familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }
}

/** Empreinte SHA-256 (hexadécimal) d'un jeton : c'est elle qui est stockée. */
export function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

function generateToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

function truncate(value: string | undefined): string | undefined {
  return value?.slice(0, USER_AGENT_MAX_LENGTH);
}

function invalidToken(): UnauthorizedException {
  return new UnauthorizedException('Session expirée ou invalide. Reconnecte-toi.');
}
