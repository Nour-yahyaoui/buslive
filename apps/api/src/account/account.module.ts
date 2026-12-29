import { Module } from '@nestjs/common';

import { AuthModule } from '../auth/auth.module';
import { EmailVerificationModule } from '../email-verification/email-verification.module';
import { LiveModule } from '../live/live.module';
import { RidesModule } from '../rides/rides.module';
import { AccountController } from './account.controller';
import { AccountService } from './account.service';
import { UnverifiedAccountsService } from './unverified-accounts.service';

/** Suppression de compte (anonymisation des contributions), y compris des comptes jamais confirmés. */
@Module({
  imports: [AuthModule, EmailVerificationModule, LiveModule, RidesModule],
  controllers: [AccountController],
  providers: [AccountService, UnverifiedAccountsService],
})
export class AccountModule {}
