import { NestFactory } from '@nestjs/core';
import type { IncomingMessage, ServerResponse } from 'http';

// Sonde temporaire : vérifie que le preset NestJS de Vercel utilise bien
// l'export par défaut, sans démarrer l'application.
void NestFactory;

export default function handler(req: IncomingMessage, res: ServerResponse): void {
  res.statusCode = 200;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.end(
    JSON.stringify({
      probe: 'minimal-handler',
      url: req.url,
      vercel: Boolean(process.env.VERCEL),
      node: process.version,
    }),
  );
}
