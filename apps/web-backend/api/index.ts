import type { Request, Response } from 'express';

import { getExpressHandler } from '../src/app-server';

/**
 * Fonction serverless unique du backend web.
 *
 * Vercel ne gère le catch-all (`[...slug]`) que pour Next.js : pour un projet
 * Node classique, une route dynamique ne couvre qu'un seul segment. `vercel.json`
 * réécrit donc `/api/…` (toutes profondeurs) vers cette fonction, qui reçoit
 * l'URL d'origine (`/api/v1/…`) et laisse Nest faire son routage.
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
