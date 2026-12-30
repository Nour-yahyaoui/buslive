import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { validateEnv } from './config/env.schema';
import { AuthModule } from './auth/auth.module';
import { DocsModule } from './docs/docs.module';
import { HealthModule } from './health/health.module';
import { LiveModule } from './live/live.module';
import { NetworkModule } from './network/network.module';
import { PrismaModule } from './prisma/prisma.module';
import { ReportsModule } from './reports/reports.module';
import { UsersModule } from './users/users.module';

@Module({
  imports: [
    // Valide les variables d'environnement (zod) et rend ConfigService global.
    ConfigModule.forRoot({ isGlobal: true, cache: true, validate: validateEnv }),
    PrismaModule,
    HealthModule,
    // Documentation publique de l’API : GET /api/docs (+ alias /api/v1/docs).
    DocsModule,
    AuthModule,
    UsersModule,
    NetworkModule,
    LiveModule,
    ReportsModule,
  ],
})
export class AppModule {}
