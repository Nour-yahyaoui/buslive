import { Controller, Get, Header, Headers, HttpCode, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiExcludeEndpoint,
  ApiNoContentResponse,
  ApiOperation,
  ApiServiceUnavailableResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';

import type { AuthenticatedUser } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { RateLimit } from '../common/rate-limit/rate-limit.decorator';
import { pageLocale } from '../privacy/legal.controller';
import { EmailVerificationService } from './email-verification.service';
import { verificationPage } from './verification-content';

@ApiTags('Authentification')
@Controller('auth/verify-email')
export class EmailVerificationController {
  constructor(private readonly verification: EmailVerificationService) {}

  /**
   * Page ouverte depuis l'email (navigateur du téléphone). Publique ; le jeton
   * est dans les paramètres, que les journaux ne gardent jamais (redactPath).
   * Pas dans Swagger : c'est une page HTML, pas une route de l'app.
   */
  @Get()
  @Public()
  @RateLimit({ by: 'ip', max: 20, windowSeconds: 60 })
  @ApiExcludeEndpoint()
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  async page(
    @Query('token') token?: string,
    @Headers('accept-language') acceptLanguage?: string,
  ): Promise<string> {
    const result = await this.verification.verify(typeof token === 'string' ? token : '');
    return verificationPage(result.locale ?? pageLocale(undefined, acceptLanguage), result.outcome);
  }

  @Post('resend')
  @HttpCode(204)
  @ApiBearerAuth()
  // Un email coûte (quota du fournisseur) et peut servir à harceler une adresse.
  @RateLimit({ max: 3, windowSeconds: 3600 })
  @ApiOperation({ summary: 'Renvoyer le lien de confirmation de l’adresse email' })
  @ApiNoContentResponse({ description: 'Email envoyé.' })
  @ApiConflictResponse({ description: 'Adresse déjà confirmée.' })
  @ApiServiceUnavailableResponse({ description: 'Envoi impossible pour le moment.' })
  @ApiTooManyRequestsResponse({ description: 'Trop de demandes.' })
  resend(@CurrentUser() user: AuthenticatedUser): Promise<void> {
    return this.verification.resend(user.id);
  }
}
