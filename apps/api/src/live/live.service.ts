import {
  distanceMeters,
  etaMinutes,
  isInTunisia,
  isSpeedPlausible,
  LIVE_RULES,
  type LiveArrival,
  type LiveSession as LiveSessionDto,
  type LiveSessionEndReason,
  type PositionBatch,
  type PositionBatchResult,
  type PositionSample,
  progressMinutes,
  projectOnRoute,
  type StartLiveSessionInput,
  TRUST_RULES,
  voteWeight,
} from '@buslive/shared';
import {
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleDestroy,
  type OnModuleInit,
} from '@nestjs/common';

import type { LiveSession } from '../generated/prisma/client';
import { VISIBLE_LINE } from '../network/network.filters';
import { PrismaService } from '../prisma/prisma.service';
import { LiveBroadcaster } from './live.broadcaster';
import { LiveEvents } from './live.events';
import { type ActiveSharer, LiveRegistry } from './live.registry';
import { type RouteData, RouteCacheService } from './route-cache.service';

/** Fréquence du ménage des partages inactifs ou trop longs. */
const SWEEP_INTERVAL_MS = 60_000;
/** Âge maximal d'une position reçue (une position trop ancienne n'a plus d'intérêt). */
const MAX_POSITION_AGE_MS = 10 * 60 * 1000;
/**
 * Recul toléré sur le parcours (m) : le GPS d'un bus à l'arrêt oscille. La
 * position est acceptée (le bus reste « frais » sur la carte), mais son
 * avancement ne recule jamais.
 */
const BACKWARD_TOLERANCE_M = 30;
/** Marge ajoutée à la distance maximale parcourue depuis la dernière position (m). */
const FORWARD_MARGIN_M = 300;
/**
 * Deux points du tracé à moins de 20 m d'écart de la position sont jugés « aussi
 * proches » (imprécision du GPS, deux voies d'une même rue). Sert à préférer le
 * début du parcours pour la première position, et à repérer un refus « hors
 * fenêtre » (le meilleur point de la fenêtre est plus de 20 m moins bon que le
 * meilleur point de tout le tracé).
 */
const AMBIGUITY_M = 20;
/** Après ce nombre de refus « hors fenêtre » consécutifs, recherche sur tout le tracé. */
const MAX_OUT_OF_WINDOW_REFUSALS = 3;
/** Tolérance d'horloge du téléphone (une position « dans le futur »). */
const MAX_CLOCK_SKEW_MS = 60 * 1000;

/** Un sens de ligne qui dessert un arrêt (pour calculer les arrivées en direct). */
export interface StopServing {
  lineId: string;
  directionId: string;
  minutesFromStart: number;
  line: LiveArrival['line'];
  direction: LiveArrival['direction'];
}

/**
 * « Je suis dans le bus » : démarrage, positions, arrêt des partages, et bus en
 * direct qui en découlent.
 */
@Injectable()
export class LiveService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(LiveService.name);
  private sweepTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly routes: RouteCacheService,
    private readonly registry: LiveRegistry,
    private readonly broadcaster: LiveBroadcaster,
    private readonly events: LiveEvents,
  ) {}

  async onModuleInit(): Promise<void> {
    // Le registre est en mémoire : après un redémarrage de l'API, les partages
    // encore marqués « en cours » en base sont perdus. On les clôt proprement.
    try {
      await this.prisma.liveSession.updateMany({
        where: { status: 'ACTIVE' },
        data: { status: 'ENDED', endReason: 'INACTIVE', endedAt: new Date() },
      });
    } catch (error) {
      this.logger.warn(`Nettoyage des partages impossible : ${(error as Error).message}`);
    }
    // .catch() obligatoire : un rejet non intercepté arrêterait tout le processus.
    this.sweepTimer = setInterval(() => {
      this.sweep(Date.now()).catch((error: unknown) =>
        this.logger.error(`Ménage des partages impossible : ${errorMessage(error)}`),
      );
    }, SWEEP_INTERVAL_MS);
    this.sweepTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.sweepTimer) clearInterval(this.sweepTimer);
  }

  /** Commence un partage. Un éventuel partage précédent de l'utilisateur est clos. */
  async start(userId: string, input: StartLiveSessionInput): Promise<LiveSessionDto> {
    const direction = await this.prisma.lineDirection.findFirst({
      where: { id: input.directionId, lineId: input.lineId, line: VISIBLE_LINE },
      select: { id: true },
    });
    if (!direction) throw new NotFoundException('Ligne ou sens introuvable.');
    await this.routes.get(input.directionId); // vérifie que le parcours est exploitable

    for (const previous of this.registry.all().filter((s) => s.userId === userId)) {
      await this.endSession(previous.sessionId, 'REPLACED');
    }
    await this.prisma.liveSession.updateMany({
      where: { userId, status: 'ACTIVE' },
      data: { status: 'ENDED', endReason: 'REPLACED', endedAt: new Date() },
    });

    const session = await this.prisma.liveSession.create({
      data: { userId, lineId: input.lineId, directionId: input.directionId },
    });
    // Un passager fiable pèse plus dans la position du bus (score de confiance).
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { trustScore: true },
    });
    this.registry.add({
      sessionId: session.id,
      userId,
      lineId: session.lineId,
      directionId: session.directionId,
      startedAt: session.startedAt.getTime(),
      weight: voteWeight(user?.trustScore ?? 0),
      last: null,
      outOfWindowRefusals: 0,
    });
    return toDto(session);
  }

  /**
   * Reçoit un lot de positions. Chaque position est vérifiée (âge, précision,
   * Tunisie, intervalle, vitesse, distance au parcours) ; seules les positions
   * plausibles font avancer le bus.
   */
  async addPositions(
    userId: string,
    sessionId: string,
    batch: PositionBatch,
    now = new Date(),
  ): Promise<PositionBatchResult> {
    const sharer = this.registry.get(sessionId);
    if (!sharer || sharer.userId !== userId) {
      // Partage déjà terminé (ex. arrivé au terminus) : on le signale à l'app.
      const ended = await this.findOwnSession(userId, sessionId);
      return {
        accepted: 0,
        rejected: batch.points.length,
        onRoute: false,
        sharersOnVehicle: 0,
        session: toDto(ended),
      };
    }

    const route = await this.routes.get(sharer.directionId);
    const points = [...batch.points].sort(
      (a, b) => Date.parse(a.recordedAt) - Date.parse(b.recordedAt),
    );
    let accepted = 0;
    let onRoute = false;
    for (const sample of points) {
      const verdict = this.evaluate(sharer, sample, route, now.getTime());
      onRoute = verdict.onRoute;
      if (verdict.accept) {
        // Après une recherche sur tout le tracé, on ne sait pas par où le bus est
        // passé : aucun passage d'arrêt n'est annoncé (statistiques, preuves).
        if (!verdict.relocated) this.emitPassedStops(sharer, route, verdict.state);
        sharer.last = verdict.state;
        sharer.outOfWindowRefusals = 0;
        accepted++;
      } else if (verdict.outOfWindow) {
        // Les autres refus (précision, intervalle, vitesse…) ne comptent pas.
        sharer.outOfWindowRefusals++;
      }
    }
    const rejected = points.length - accepted;

    // Aucune position retenue : rien n'a changé, on n'écrit pas en base (un lot
    // de positions refusées ne doit rien coûter d'autre qu'un calcul en mémoire).
    // Le partage est encore au registre, donc en cours : la réponse se construit
    // depuis la mémoire. Conséquence voulue : « rejected_positions » ne compte
    // que les refus des lots qui contiennent au moins une position acceptée.
    let session: LiveSessionDto;
    if (accepted > 0) {
      session = toDto(
        await this.prisma.liveSession.update({
          where: { id: sessionId },
          data: {
            acceptedPositions: { increment: accepted },
            rejectedPositions: { increment: rejected },
            ...(sharer.last && {
              lastLatitude: sharer.last.position.latitude,
              lastLongitude: sharer.last.position.longitude,
              lastPositionAt: new Date(sharer.last.recordedAt),
            }),
          },
        }),
      );
    } else {
      session = activeSessionDto(sharer);
    }
    const sharersOnVehicle = this.registry.sharersOnSameVehicle(sessionId, now.getTime());

    if (accepted > 0) {
      this.broadcaster.schedule(sharer.lineId);
      if (sharer.last && this.reachedTerminus(sharer.last, route)) {
        session = toDto(await this.endSession(sessionId, 'TERMINUS'));
      }
    }

    return { accepted, rejected, onRoute, sharersOnVehicle, session };
  }

  /** Arrêt du partage à la demande de l'utilisateur. */
  async end(userId: string, sessionId: string): Promise<LiveSessionDto> {
    const session = await this.findOwnSession(userId, sessionId);
    if (session.status === 'ENDED') return toDto(session);
    return toDto(await this.endSession(sessionId, 'USER'));
  }

  /** Bus en direct d'une ligne. */
  lineVehicles(lineId: string) {
    return this.registry.lineVehicles(lineId, Date.now());
  }

  /** Bus en direct qui approchent d'un arrêt, du plus proche au plus lointain. */
  arrivalsAtStop(servings: readonly StopServing[], now = Date.now()): LiveArrival[] {
    const arrivals: LiveArrival[] = [];
    for (const serving of servings) {
      for (const vehicle of this.registry.vehicleGroups(serving.lineId, now)) {
        if (vehicle.directionId !== serving.directionId) continue;
        const eta = etaMinutes(vehicle.progressMinutes, serving.minutesFromStart);
        if (eta === null) continue; // bus déjà passé
        arrivals.push({
          vehicleId: vehicle.id,
          line: serving.line,
          direction: serving.direction,
          etaMinutes: eta,
          updatedAt: new Date(vehicle.updatedAt).toISOString(),
        });
      }
    }
    return arrivals.sort((a, b) => a.etaMinutes - b.etaMinutes);
  }

  /**
   * Clôt les partages sans position récente ou trop longs. Chaque clôture est
   * isolée : un échec (base indisponible…) est journalisé et n'empêche pas de
   * clore les partages suivants.
   */
  async sweep(now: number): Promise<void> {
    for (const sharer of this.registry.all()) {
      const lastActivity = sharer.last?.recordedAt ?? sharer.startedAt;
      let reason: LiveSessionEndReason | null = null;
      if (now - sharer.startedAt > LIVE_RULES.maxDurationMinutes * 60_000) {
        reason = 'MAX_DURATION';
      } else if (now - lastActivity > LIVE_RULES.inactiveAfterMinutes * 60_000) {
        reason = 'INACTIVE';
      }
      if (!reason) continue;
      try {
        await this.endSession(sharer.sessionId, reason);
      } catch (error) {
        this.logger.error(
          `Clôture du partage ${sharer.sessionId} (${reason}) impossible : ${errorMessage(error)}`,
        );
      }
    }
  }

  private evaluate(sharer: ActiveSharer, sample: PositionSample, route: RouteData, now: number) {
    const at = Date.parse(sample.recordedAt);
    const point = { latitude: sample.latitude, longitude: sample.longitude };
    const last = sharer.last;
    // Dernière position jugée mal placée (3 refus « hors fenêtre » de suite) : on
    // cherche de nouveau sur tout le tracé, au plus proche (sans préférence pour
    // le début, qui reproduirait l'erreur), et l'avancement peut reculer.
    const relocated = last !== null && sharer.outOfWindowRefusals >= MAX_OUT_OF_WINDOW_REFUSALS;
    // Recherche limitée à ce que le bus a pu parcourir depuis la dernière position
    // acceptée : sur un aller-retour par la même rue ou une boucle, la voie d'en
    // face est souvent plus proche à cause de l'imprécision du GPS.
    const window =
      last && !relocated
        ? {
            fromMeters: last.distanceAlongMeters - BACKWARD_TOLERANCE_M,
            toMeters:
              last.distanceAlongMeters +
              LIVE_RULES.maxSpeedMetersPerSecond * (Math.max(0, at - last.recordedAt) / 1000) +
              FORWARD_MARGIN_M,
          }
        : undefined;
    // Première position : à égalité (à 20 m près), le début du parcours l'emporte.
    const projection = projectOnRoute(point, route.shape, window, last ? 0 : AMBIGUITY_M);
    const onRoute = projection.distanceToRouteMeters <= LIVE_RULES.maxDistanceToRouteMeters;
    // Hors fenêtre : la position est sur le tracé, mais le meilleur point de la
    // fenêtre est hors du tracé ou nettement moins bon (souvent un point bloqué
    // au bord de la fenêtre, que le bus n'a pas pu atteindre).
    let physicallyOnRoute = onRoute;
    let outOfWindowCandidate = false;
    if (window) {
      const anywhere = projectOnRoute(point, route.shape);
      physicallyOnRoute = anywhere.distanceToRouteMeters <= LIVE_RULES.maxDistanceToRouteMeters;
      outOfWindowCandidate =
        physicallyOnRoute &&
        (!onRoute ||
          projection.distanceToRouteMeters - anywhere.distanceToRouteMeters > AMBIGUITY_M);
    }
    // L'avancement ne recule jamais (oscillation du GPS dans la tolérance), sauf
    // pour corriger une position mal placée.
    const distanceAlongMeters =
      last && !relocated
        ? Math.max(projection.distanceAlongMeters, last.distanceAlongMeters)
        : projection.distanceAlongMeters;

    // Contrôles indépendants du tracé.
    const plausible =
      at <= now + MAX_CLOCK_SKEW_MS &&
      now - at <= MAX_POSITION_AGE_MS &&
      sample.accuracy <= LIVE_RULES.maxAccuracyMeters &&
      isInTunisia(point) &&
      (!last || at - last.recordedAt >= LIVE_RULES.minIntervalSeconds * 1000) &&
      (!last || isSpeedPlausible({ point: last.position, at: last.recordedAt }, { point, at }));
    // Un refus « hors fenêtre » ne compte que pour une position par ailleurs valable.
    const outOfWindow = plausible && outOfWindowCandidate;
    const accept =
      plausible &&
      onRoute &&
      !outOfWindow &&
      (!last ||
        relocated ||
        projection.distanceAlongMeters >= last.distanceAlongMeters - BACKWARD_TOLERANCE_M);

    return {
      accept,
      // Pour l'app : le passager est-il sur le tracé (même si la position est refusée) ?
      onRoute: physicallyOnRoute,
      outOfWindow,
      relocated,
      state: {
        position: point,
        recordedAt: at,
        distanceAlongMeters,
        progressMinutes: progressMinutes(distanceAlongMeters, route.milestones),
      },
    };
  }

  private reachedTerminus(last: NonNullable<ActiveSharer['last']>, route: RouteData): boolean {
    return (
      distanceMeters(last.position, route.terminus) <= LIVE_RULES.terminusRadiusMeters &&
      last.progressMinutes >= route.terminus.minutesFromStart - 1
    );
  }

  private async endSession(sessionId: string, reason: LiveSessionEndReason): Promise<LiveSession> {
    // Base d'abord, mémoire ensuite : si l'écriture échoue, le partage reste au
    // registre et le prochain ménage réessaiera de le clore (sinon il resterait
    // « en cours » en base sans que plus rien ne le surveille).
    // Mise à jour CONDITIONNELLE (encore ACTIVE) : si deux clôtures se croisent
    // (deux « Arrêter », ou le ménage pendant l'appui), une seule l'emporte.
    const { count } = await this.prisma.liveSession.updateMany({
      where: { id: sessionId, status: 'ACTIVE' },
      data: { status: 'ENDED', endReason: reason, endedAt: new Date() },
    });
    const sharer = this.registry.remove(sessionId);
    const session = await this.prisma.liveSession.findUniqueOrThrow({ where: { id: sessionId } });
    this.broadcaster.schedule(sharer?.lineId ?? session.lineId);
    // Déjà clos par un autre appel : son motif est gardé, et la récompense
    // éventuelle a été (ou sera) versée par cet appel-là, pas une seconde fois.
    if (count !== 1) return session;

    // Partage mené à bien (terminus ou arrêt volontaire, assez long) : récompensé.
    const minutes =
      ((session.endedAt ?? new Date()).getTime() - session.startedAt.getTime()) / 60_000;
    if (
      (reason === 'TERMINUS' || reason === 'USER') &&
      session.acceptedPositions >= TRUST_RULES.sharingMinAcceptedPositions &&
      minutes >= TRUST_RULES.sharingMinMinutes
    ) {
      this.events.emit('sharingCompleted', { userId: session.userId, sessionId });
    }
    return session;
  }

  /**
   * Signale chaque arrêt que le bus vient de dépasser (avancement passé d'avant
   * à après l'arrêt). Sert aux statistiques et aux preuves automatiques des
   * signalements. Rien n'est émis pour la toute première position (on ne sait
   * pas d'où vient le bus).
   */
  private emitPassedStops(
    sharer: ActiveSharer,
    route: RouteData,
    next: NonNullable<ActiveSharer['last']>,
  ): void {
    const previous = sharer.last;
    if (!previous) return;
    for (const stop of route.stops) {
      if (
        previous.progressMinutes < stop.minutesFromStart &&
        next.progressMinutes >= stop.minutesFromStart
      ) {
        this.events.emit('stopPassed', {
          sessionId: sharer.sessionId,
          lineId: sharer.lineId,
          directionId: sharer.directionId,
          stopId: stop.stopId,
          observedAt: new Date(next.recordedAt),
        });
      }
    }
  }

  private async findOwnSession(userId: string, sessionId: string): Promise<LiveSession> {
    const session = await this.prisma.liveSession.findFirst({ where: { id: sessionId, userId } });
    if (!session) throw new NotFoundException('Partage introuvable.');
    return session;
  }
}

/** Message lisible d'une erreur inconnue (une promesse peut rejeter autre chose qu'une Error). */
function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Partage en cours, décrit depuis le registre (sans lecture en base). */
function activeSessionDto(sharer: ActiveSharer): LiveSessionDto {
  return {
    id: sharer.sessionId,
    lineId: sharer.lineId,
    directionId: sharer.directionId,
    status: 'ACTIVE',
    endReason: null,
    startedAt: new Date(sharer.startedAt).toISOString(),
  };
}

function toDto(session: LiveSession): LiveSessionDto {
  return {
    id: session.id,
    lineId: session.lineId,
    directionId: session.directionId,
    status: session.status,
    endReason: session.endReason,
    startedAt: session.startedAt.toISOString(),
  };
}
