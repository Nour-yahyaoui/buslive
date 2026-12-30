import { Module } from '@nestjs/common';

import { ApiDocsController, DocsController } from './docs.controller';

/**
 * Documentation publique de l’API (GET /api/docs et GET /api/v1/docs).
 * Volontairement sans Prisma ni service : la page est entièrement statique.
 */
@Module({
  controllers: [DocsController, ApiDocsController],
})
export class DocsModule {}
