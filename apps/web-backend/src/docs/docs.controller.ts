import { Controller, Get, Query, Res } from '@nestjs/common';
import type { Response } from 'express';

import { Public } from '../auth/decorators/public.decorator';
import { getDocsBody } from './docs-content';

/**
 * Documentation publique du backend.
 *
 * Deux contrôleurs servent le même contenu :
 * - `DocsController` sous le préfixe global → GET /api/v1/docs
 * - `ApiDocsController` hors préfixe (exclusion déclarée dans app-server.ts)
 *   → GET /api/docs, l’URL courte demandée par l’équipe.
 *
 * Page statique : aucun accès base de données. `?format=json` renvoie la
 * spécification machine-generated depuis les mêmes données que le HTML.
 */
const DOCS_CSP = "default-src 'self'; style-src 'unsafe-inline'";

function sendDocs(format: string | undefined, res: Response): void {
  const { contentType, body } = getDocsBody(format);
  res
    .status(200)
    .type(contentType)
    .setHeader('Content-Security-Policy', DOCS_CSP)
    .setHeader('Cache-Control', 'public, max-age=300')
    .send(body);
}

@Public()
@Controller('docs')
export class DocsController {
  @Get()
  docs(@Query('format') format: string | undefined, @Res() res: Response): void {
    sendDocs(format, res);
  }
}

@Public()
@Controller('api/docs')
export class ApiDocsController {
  @Get()
  docs(@Query('format') format: string | undefined, @Res() res: Response): void {
    sendDocs(format, res);
  }
}
