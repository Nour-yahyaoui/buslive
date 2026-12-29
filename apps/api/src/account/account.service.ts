import {
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';

import { PasswordService } from '../auth/password.service';
import { LiveService } from '../live/live.service';
import { PrismaService } from '../prisma/prisma.service';
import { RidesService } from '../rides/rides.service';

/**
 * Suppression de compte (exigée par Google Play, et droit de la personne).
 *
 * - Supprimé : le compte et tout ce qui lui est propre (sessions, favoris,
 *   alertes, notifications, téléphones, points de confiance, partages, liens
 *   de suivi, demandes de covoiturage) — par les règles ON DELETE CASCADE.
 * - Anonymisé : les signalements et les votes restent, SANS auteur
 *   (ON DELETE SET NULL), pour ne pas fausser l'information des autres
 *   passagers ni les statistiques ; les arrêts proposés gardent leur statut ;
 *   les actions d'un ANCIEN modérateur restent au journal, avec moderator_id
 *   NULL et son nom gardé dans details.moderatorName.
 * - Toutes les vérifications (compte, mot de passe, rôle) sont faites AVANT le
 *   premier effet : un refus ne laisse rien à moitié fait.
 * - Avant la suppression : les trajets de covoiturage à venir sont annulés
 *   (passagers prévenus) et les partages en direct arrêtés.
 */
@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly passwords: PasswordService,
    private readonly live: LiveService,
    private readonly rides: RidesService,
  ) {}

  async delete(userId: string, password: string, now = new Date()): Promise<void> {
    const user = await this.prisma.user.findUnique({ where: { id: userId } });
    if (!user) throw new NotFoundException('Compte introuvable.');
    // 403 et non 401 : un 401 ferait croire à l'app que la session a expiré.
    if (!(await this.passwords.verify(user.passwordHash, password))) {
      throw new ForbiddenException('Mot de passe incorrect.');
    }
    // Un modérateur en poste doit d'abord redevenir simple utilisateur (décision
    // d'un administrateur, inscrite au journal). Ensuite seulement, son compte
    // peut être supprimé : ses actions passées restent au journal.
    if (user.role !== 'USER') {
      throw new ConflictException(
        'Un compte de modération ne peut pas être supprimé ici : demande d’abord à un administrateur de retirer ton rôle.',
      );
    }

    await this.release(userId, now);
    await this.prisma.user.delete({ where: { id: userId } });
    // Seul l'identifiant technique est journalisé (jamais l'email).
    this.logger.log(`Compte ${userId} supprimé.`);
  }

  /**
   * Suppression automatique d'un compte jamais confirmé (30 jours, voir
   * UnverifiedAccountsService). Revérifie, juste avant, que le compte est
   * toujours un compte simple non confirmé, et supprime sous cette même
   * condition : un compte confirmé à la dernière seconde est gardé.
   * Renvoie true si le compte a été supprimé.
   */
  async eraseUnverified(userId: string, now = new Date()): Promise<boolean> {
    const where = { id: userId, emailVerifiedAt: null, role: 'USER' as const };
    if (!(await this.prisma.user.findFirst({ where, select: { id: true } }))) return false;
    await this.release(userId, now);
    const { count } = await this.prisma.user.deleteMany({ where });
    if (count === 1) this.logger.log(`Compte non confirmé ${userId} supprimé.`);
    return count === 1;
  }

  /** Avant une suppression : partages en direct arrêtés, covoiturages à venir annulés. */
  private async release(userId: string, now: Date): Promise<void> {
    const sessions = await this.prisma.liveSession.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { id: true },
    });
    for (const session of sessions) await this.live.end(userId, session.id);

    const offers = await this.prisma.rideOffer.findMany({
      where: { driverId: userId, status: 'ACTIVE', departureAt: { gt: now } },
      select: { id: true },
    });
    for (const offer of offers) await this.rides.forceCancel(offer.id, now);
  }
}
