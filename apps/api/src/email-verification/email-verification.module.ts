import { Module } from '@nestjs/common';

import { EmailModule } from '../email/email.module';
import { EmailVerificationController } from './email-verification.controller';
import { EmailVerificationService } from './email-verification.service';

/**
 * Confirmation de l'adresse email. Ne dépend ni d'AuthModule ni d'AccountModule
 * (qui l'importent tous deux) : pas de dépendance circulaire.
 */
@Module({
  imports: [EmailModule],
  controllers: [EmailVerificationController],
  providers: [EmailVerificationService],
  exports: [EmailVerificationService],
})
export class EmailVerificationModule {}
