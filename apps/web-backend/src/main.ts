import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';

import { API_PREFIX } from './constants';
import type { Env } from './config/env.schema';

/**
 * Point d'entrée du backend web.
 *
 * Vercel détecte NestJS à partir de ce fichier (`src/main.ts`), à condition
 * qu'il importe `@nestjs/core` directement : toute l'application est alors
 * compilée en une seule fonction serverless, et le routeur de Nest distribue
 * les requêtes vers les contrôleurs.
 *
 * Particularité du runtime Vercel : le module est importé comme *handler*. S'il
 * ne fait qu'appeler `app.listen()`, Vercel attend environ une seconde puis
 * échoue (`FUNCTION_INVOCATION_FAILED`) — or le boot de Nest + Prisma + argon2
 * dépasse largement ce délai. On expose donc une fonction par défaut qui
 * initialise Nest une seule fois (promesse partagée, réutilisée par les
 * instances chaudes) puis délègue à l'instance Express.
 *
 * `AppModule` est importé dynamiquement : si un module du graphe (Prisma,
 * argon2, pg…) manque dans le bundle serverless, l'erreur est renvoyée dans la
 * réponse HTTP au lieu d'un 500 opaque de la plateforme.
 *
 * En local, le même code démarre un serveur HTTP classique : rien ne change
 * pour `pnpm dev` ni pour `pnpm start`.
 */
async function createApp(): Promise<NestExpressApplication> {
  // Import dynamique volontaire (voir le commentaire ci-dessus).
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

/** Vercel expose aussi `VERCEL=1` sur les déploiements de préversion. */
const onVercel = Boolean(process.env.VERCEL);

type ExpressHandler = (req: Request, res: Response, next?: NextFunction) => void;

function errorDetails(error: unknown): { message: string; stack?: string } {
  if (error instanceof Error) {
    return { message: error.message, stack: error.stack?.split('\n').slice(0, 6).join('\n') };
  }
  return { message: String(error) };
}

/** Handler de secours : le démarrage a échoué, on explique pourquoi. */
function bootFailureHandler(error: unknown): ExpressHandler {
  const details = errorDetails(error);
  console.error('[bootstrap] démarrage impossible', error);
  return (_req: Request, res: Response) => {
    res.statusCode = 500;
    res.setHeader('content-type', 'application/json; charset=utf-8');
    res.end(
      JSON.stringify({
        statusCode: 500,
        error: 'BOOT_FAILED',
        message: `Le backend n'a pas pu démarrer : ${details.message}`,
        stack: details.stack,
      }),
    );
  };
}

/** Initialisation unique côté serverless (partagée entre les invocations). */
const expressHandler: Promise<ExpressHandler> | null = onVercel
  ? (async (): Promise<ExpressHandler> => {
      try {
        const app = await createApp();
        await app.init();
        return app.getHttpAdapter().getInstance() as ExpressHandler;
      } catch (error) {
        return bootFailureHandler(error);
      }
    })()
  : null;

/** Handler par défaut importé par le preset NestJS de Vercel. */
export default async function vercelHandler(req: Request, res: Response): Promise<void> {
  if (!expressHandler) {
    res.statusCode = 500;
    res.end('BusLive : handler serverless indisponible.');
    return;
  }
  const handler = await expressHandler;
  handler(req, res);
}

async function bootstrap(): Promise<void> {
  // Sur Vercel, c'est `vercelHandler` qui sert les requêtes.
  if (onVercel) return;

  const app = await createApp();
  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`Web backend démarré sur http://localhost:${port}/${API_PREFIX}/v1`);
}

void bootstrap();
