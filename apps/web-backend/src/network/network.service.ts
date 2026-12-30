import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { pointToPolylineMeters } from '../common/geo/polyline';
import { progressMinutes, projectOnRoute, stopMilestones, type GeoPoint } from '@buslive/shared';

interface ShapeStop {
  latitude: number;
  longitude: number;
  minutesFromStart: number;
}

@Injectable()
export class NetworkService {
  constructor(private readonly prisma: PrismaService) {}

  async listGovernorates() {
    return this.prisma.governorate.findMany({ orderBy: { nameFr: 'asc' } });
  }

  async listLines(opts: { governorateId?: string; search?: string } = {}) {
    return this.prisma.line.findMany({
      where: {
        ...(opts.governorateId ? { governorateId: opts.governorateId } : {}),
        ...(opts.search
          ? {
              OR: [
                { nameFr: { contains: opts.search, mode: 'insensitive' as const } },
                { nameAr: { contains: opts.search, mode: 'insensitive' as const } },
                { code: { contains: opts.search, mode: 'insensitive' as const } },
              ],
            }
          : {}),
      },
      orderBy: { nameFr: 'asc' },
      include: { governorate: true, directions: { include: { stops: true } } },
    });
  }

  async getLine(id: string) {
    const line = await this.prisma.line.findUnique({
      where: { id },
      include: {
        governorate: true,
        directions: {
          include: { stops: { include: { stop: true } }, trips: true },
          orderBy: { direction: 'asc' },
        },
      },
    });
    if (!line) throw new NotFoundException('Ligne introuvable.');
    return line;
  }

  async listStops(governorateId?: string) {
    return this.prisma.stop.findMany({
      where: governorateId ? { governorateId } : {},
      orderBy: { nameFr: 'asc' },
    });
  }

  async getTrips(directionId: string, opts: { date?: string } = {}) {
    const direction = await this.prisma.lineDirection.findUnique({
      where: { id: directionId },
      include: { trips: { include: { stopTimes: { include: { stop: true } } } } },
    });
    if (!direction) throw new NotFoundException('Direction introuvable.');
    const trips = direction.trips
      .filter((trip) => (opts.date ? trip.serviceDays.includes(opts.date) : true))
      .sort((a, b) => a.startTime.localeCompare(b.startTime));
    return { directionId, trips };
  }

  async findDirectionById(id: string) {
    const direction = await this.prisma.lineDirection.findUnique({
      where: { id },
      include: { stops: { include: { stop: true } }, line: true },
    });
    if (!direction) throw new NotFoundException('Direction introuvable.');
    return direction;
  }

  /**
   * Projette un point GPS sur une direction : distance parcourue, écart au
   * tracé, et avancement en « minutes depuis le terminus ».
   */
  async projectOnDirection(
    directionId: string,
    lat: number,
    lng: number,
  ): Promise<{
    distanceAlongMeters: number;
    distanceToRouteMeters: number;
    progressMinutes: number;
    points: GeoPoint[];
  }> {
    const direction = await this.findDirectionById(directionId);
    const points = this.parseShape(direction.shape);
    const stops: ShapeStop[] = direction.stops.map((s) => ({
      latitude: s.stop.latitude,
      longitude: s.stop.longitude,
      minutesFromStart: s.minutesFromStart,
    }));
    const milestones = stopMilestones(points, stops);
    const proj = projectOnRoute({ latitude: lat, longitude: lng }, points);
    return {
      distanceAlongMeters: proj.distanceAlongMeters,
      distanceToRouteMeters: proj.distanceToRouteMeters,
      progressMinutes: progressMinutes(proj.distanceAlongMeters, milestones),
      points,
    };
  }

  /** Recherche la direction la plus proche d'un point (option : restreinte à une ligne). */
  async findNearestDirection(
    lat: number,
    lng: number,
    opts: { lineId?: string } = {},
  ): Promise<{ directionId: string; lineId: string; distanceMeters: number }> {
    const lines = await this.prisma.line.findMany({
      where: opts.lineId ? { id: opts.lineId } : {},
      include: { directions: true },
    });
    let best: { directionId: string; lineId: string; distanceMeters: number } | null = null;
    for (const line of lines) {
      for (const dir of line.directions) {
        const points = this.parseShape(dir.shape);
        const d = pointToPolylineMeters(points, lat, lng);
        if (!best || d < best.distanceMeters) {
          best = { directionId: dir.id, lineId: line.id, distanceMeters: d };
        }
      }
    }
    if (!best) throw new NotFoundException('Aucune direction disponible.');
    return best;
  }

  private parseShape(shape: unknown): GeoPoint[] {
    try {
      const raw = shape as { coordinates?: [number, number][] };
      return (raw?.coordinates ?? []).map(([lng, lat]) => ({ latitude: lat, longitude: lng }));
    } catch {
      return [];
    }
  }
}
