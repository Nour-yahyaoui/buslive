import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';

import { AppModule } from './app.module';
import { API_PREFIX } from './constants';
import type { Env } from './config/env.schema';

/**
 * Point d'entrée du backend web.
 *
 * Vercel détecte NestJS à partir de ce fichier (`src/main.ts`), à condition
 * qu'il importe `@nestjs/core` directement : toute l'application est alors
 * compilée en une seule fonction serverless, et le routeur de Nest distribue
 * les requêtes vers les contrôleurs. En local, `app.listen()` démarre un
 * serveur HTTP classique — le code est identique dans les deux cas.
 */
async function bootstrap(): Promise<void> {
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

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');
  console.log(`Web backend démarré sur http://localhost:${port}/${API_PREFIX}/v1`);
}

void bootstrap();
