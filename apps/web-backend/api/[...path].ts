import type { Request, Response } from 'express';

import { getExpressHandler } from '../src/app-server';

/**
 * Fonction serverless unique du backend web.
 *
 * Toutes les routes de l'API sont sous `/api/…` (préfixe `/api/v1`), donc le
 * catch-all suffit : Nest fait ensuite son propre routage. L'export par défaut
 * est le handler attendu par le runtime Node de Vercel.
 */
export default async function handler(req: Request, res: Response): Promise<void> {
  try {
    const express = await getExpressHandler();
    express(req, res);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const stack =
      error instanceof Error ? error.stack?.split('\n').slice(0, 6).join('\n') : undefined;
    console.error('[serverless] démarrage impossible', error);
    if (!res.headersSent) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json; charset=utf-8');
    }
    res.end(
      JSON.stringify({
        statusCode: 500,
        error: 'BOOT_FAILED',
        message: `Le backend n'a pas pu démarrer : ${message}`,
        stack,
      }),
    );
  }
}
