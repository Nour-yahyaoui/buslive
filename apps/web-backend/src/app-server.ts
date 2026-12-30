import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

import { API_PREFIX } from './constants';
import type { Env } from './config/env.schema';

/**
 * Construction de l'application Nest, partagée entre le serveur local
 * (`main.ts`) et la fonction serverless (`api/[...path].ts`).
 *
 * `AppModule` est importé dynamiquement pour que l'initialisation puisse être
 * tentée dans un `try/catch` : si un module du graphe manque dans le bundle
 * serverless (Prisma, pg, argon2…), l'appelant renvoie une erreur explicite au
 * lieu d'un 500 opaque de la plateforme.
 */
export async function createApp(): Promise<NestExpressApplication> {
  const { AppModule } = await import('./app.module');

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

  return app;
}

/** Handler Express sous-jacent (ce que la fonction serverless doit exposer). */
export type ExpressHandler = (req: Request, res: Response, next?: NextFunction) => void;

let handlerPromise: Promise<ExpressHandler> | null = null;

/**
 * Initialise Nest une seule fois par instance (les instances chaudes Vercel
 * réutilisent le conteneur d'injection) et renvoie l'instance Express.
 */
export function getExpressHandler(): Promise<ExpressHandler> {
  handlerPromise ??= (async (): Promise<ExpressHandler> => {
    const app = await createApp();
    await app.init();
    return app.getHttpAdapter().getInstance() as ExpressHandler;
  })();
  return handlerPromise;
}
