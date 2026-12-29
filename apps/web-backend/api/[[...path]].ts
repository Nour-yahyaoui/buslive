import serverless from 'serverless-http';

import { createApp } from '../src/bootstrap';

/**
 * Entrée serverless Vercel pour le backend NestJS.
 * Vercel appelle ce handler pour toutes les routes /api/* (catch-all).
 * L'app Nest est créée une seule fois (réutilisée entre les appels « chauds »).
 *
 * Déploiement : projet Vercel dont la racine est apps/web-backend, framework
 * « Other », avec ce fichier dans api/[[...path]].ts.
 */
type Handler = (req: unknown, res: unknown) => Promise<unknown>;

let cached: Handler | null = null;

async function getHandler(): Promise<Handler> {
  if (!cached) {
    const app = await createApp();
    // serverless-http encapsule l'instance Express de Nest pour le modèle (req, res) de Vercel.
    cached = serverless(app.getHttpAdapter().getInstance()) as Handler;
  }
  return cached;
}

export default async function handler(req: unknown, res: unknown): Promise<unknown> {
  const handle = await getHandler();
  return handle(req, res);
}
