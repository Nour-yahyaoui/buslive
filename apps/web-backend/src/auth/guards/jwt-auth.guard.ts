import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';

import type { Env } from '../../config/env.schema';
import { PrismaService } from '../../prisma/prisma.service';
import { IS_PUBLIC } from '../decorators/public.decorator';
import type { AuthenticatedUser } from '../auth.types';

/** Garde d'authentification JWT (global). Laisse passer les routes @Public(). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
    private readonly reflector: Reflector,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) return true;

    const request = context.switchToHttp().getRequest<Request & { user?: AuthenticatedUser }>();
    const header = request.headers['authorization'];
    if (!header || !header.startsWith('Bearer ')) {
      throw new UnauthorizedException('Token d’accès manquant.');
    }
    const token = header.slice('Bearer '.length);

    let sub: string;
    try {
      const payload = await this.jwt.verifyAsync<{ sub: string }>(token, {
        secret: this.config.get('JWT_ACCESS_SECRET', { infer: true }),
      });
      sub = payload.sub;
    } catch {
      throw new UnauthorizedException('Token invalide ou expiré.');
    }

    const user = await this.prisma.user.findUnique({ where: { id: sub } });
    if (!user || user.suspendedAt) throw new UnauthorizedException('Compte inconnu ou suspendu.');
    request.user = {
      id: user.id,
      email: user.email,
      displayName: user.displayName,
      role: user.role,
      locale: user.locale,
    };
    return true;
  }
}
