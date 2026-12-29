import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { API_PREFIX } from './constants';
import type { Env } from './config/env.schema';

/**
 * Crée l'application NestJS (initialisée mais non « écoutée »).
 * Partagée par le serveur local (main.ts) et par le handler serverless Vercel
 * (api/[[...path]].ts) : ainsi le code de bootstrap est identique dans les
 * deux cas, seul le « écoute » diffère.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
  });
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });

  app.use(helmet());
  // En production avec un seul frontend, CORS_ORIGINS contiendra son origine.
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
  });

  // Préfixe commun : /api/v1/... (santé, auth, network, live, reports…).
  app.setGlobalPrefix(`${API_PREFIX}/v1`);

  await app.init();
  return app;
}
