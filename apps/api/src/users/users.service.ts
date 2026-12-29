import {
  type Locale,
  unverifiedDeletionFrom,
  type UpdateProfileInput,
  type UserProfile,
} from '@buslive/shared';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { Prisma, type User } from '../generated/prisma/client';
import { PrismaService } from '../prisma/prisma.service';

export interface CreateUserData {
  email: string;
  passwordHash: string;
  displayName: string;
  locale: Locale;
}

@Injectable()
export class UsersService {
  /** DELETE_UNVERIFIED_ACCOUNTS : l'app annonce la suppression seulement si elle aura lieu. */
  private readonly deletionEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    this.deletionEnabled = config.get('DELETE_UNVERIFIED_ACCOUNTS', { infer: true });
  }

  /** L'email doit déjà être normalisé (EmailSchema le fait). */
  findByEmail(email: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { email } });
  }

  findById(id: string): Promise<User | null> {
    return this.prisma.user.findUnique({ where: { id } });
  }

  create(data: CreateUserData): Promise<User> {
    return this.prisma.user.create({ data });
  }

  /** Modifie les préférences du compte (langue, notifications, téléphone). */
  async update(id: string, input: UpdateProfileInput): Promise<UserProfile> {
    try {
      return this.toProfile(await this.prisma.user.update({ where: { id }, data: input }));
    } catch (error) {
      // P2025 : le compte a été supprimé entre-temps (jeton encore valide).
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
        throw new NotFoundException('Compte introuvable.');
      }
      // P2002 : le numéro est déjà lié à un autre compte.
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Ce numéro de téléphone est déjà utilisé par un autre compte.');
      }
      throw error;
    }
  }

  /**
   * Profil renvoyé au client : on choisit explicitement les champs, pour ne
   * jamais exposer passwordHash par accident.
   */
  toProfile(user: User, now = new Date()): UserProfile {
    return {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
      phone: user.phone,
      notifyReportOutcome: user.notifyReportOutcome,
      emailVerified: user.emailVerifiedAt !== null,
      // Comme UnverifiedAccountsService : jamais un modérateur ni un administrateur,
      // et une date seulement une fois la suppression annoncée par email.
      deletionFrom:
        this.deletionEnabled &&
        user.emailVerifiedAt === null &&
        user.role === 'USER' &&
        user.deletionNoticeSentAt !== null
          ? unverifiedDeletionFrom(user, now).toISOString()
          : null,
      createdAt: user.createdAt.toISOString(),
    };
  }
}
