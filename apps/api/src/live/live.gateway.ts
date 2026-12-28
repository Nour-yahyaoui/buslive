import { LIVE_EVENTS } from '@buslive/shared';
import {
  ConnectedSocket,
  MessageBody,
  type OnGatewayInit,
  SubscribeMessage,
  WebSocketGateway,
} from '@nestjs/websockets';
import type { Namespace, Socket } from 'socket.io';
import { z } from 'zod';

import { Public } from '../auth/decorators/public.decorator';
import { VISIBLE_LINE } from '../network/network.filters';
import { PrismaService } from '../prisma/prisma.service';
import { LiveBroadcaster, lineRoom } from './live.broadcaster';
import { LiveRegistry } from './live.registry';

const WatchLineSchema = z.object({ lineId: z.uuid() });

/**
 * Nombre maximal de lignes suivies en même temps par un client. L'app n'en suit
 * que quelques-unes (celles affichées) ; la limite empêche un client de
 * s'abonner à des milliers de salles pour charger la diffusion.
 */
const MAX_WATCHED_LINES = 20;

/**
 * Socket.io, espace « /live » : les spectateurs (sans compte) suivent les bus
 * d'une ligne.
 *   client → serveur : « watch:line » { lineId } / « unwatch:line » { lineId }
 *   serveur → client : « vehicles » { lineId, vehicles: [...] }
 * L'ENVOI des positions passe par l'API REST (plus fiable en arrière-plan).
 */
@Public()
@WebSocketGateway({ namespace: '/live' })
export class LiveGateway implements OnGatewayInit {
  constructor(
    private readonly registry: LiveRegistry,
    private readonly broadcaster: LiveBroadcaster,
    private readonly prisma: PrismaService,
  ) {}

  afterInit(server: Namespace): void {
    this.broadcaster.attach(server);
  }

  @SubscribeMessage(LIVE_EVENTS.watchLine)
  async watchLine(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const parsed = WatchLineSchema.safeParse(body);
    if (!parsed.success) return { ok: false };
    const { lineId } = parsed.data;
    const room = lineRoom(lineId);

    // Plafond vérifié AVANT la base : un client au plafond ne coûte aucune requête.
    // Une ligne déjà suivie ne compte pas (l'app renvoie ses « watch:line » à
    // chaque reconnexion). La salle propre au socket (son id) est ignorée.
    if (!client.rooms.has(room)) {
      const watched = [...client.rooms].filter((r) => r.startsWith('line:')).length;
      if (watched >= MAX_WATCHED_LINES) return { ok: false, error: 'TOO_MANY_LINES' };
    }

    // Seules les lignes visibles (actives, gouvernorat actif) peuvent être suivies.
    const line = await this.prisma.line.findFirst({
      where: { id: lineId, ...VISIBLE_LINE },
      select: { id: true },
    });
    if (!line) return { ok: false, error: 'NOT_FOUND' };

    await client.join(room);
    // État actuel immédiatement, sans attendre la prochaine diffusion.
    client.emit(LIVE_EVENTS.vehicles, this.registry.lineVehicles(lineId, Date.now()));
    return { ok: true };
  }

  @SubscribeMessage(LIVE_EVENTS.unwatchLine)
  async unwatchLine(@ConnectedSocket() client: Socket, @MessageBody() body: unknown) {
    const parsed = WatchLineSchema.safeParse(body);
    if (!parsed.success) return { ok: false };
    await client.leave(lineRoom(parsed.data.lineId));
    return { ok: true };
  }
}
