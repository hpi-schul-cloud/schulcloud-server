import { ConfigurationModule } from '@infra/configuration';
import { AccountModule } from '@modules/account';
import { ServerMailModule } from '@modules/serverDynamicModuleWrappers/server-mail.module';
import { UserModule } from '@modules/user';
import { Module } from '@nestjs/common';
import { PasswordRecoveryConfig, PASSWORD_RECOVERY_CONFIG_TOKEN } from './password-recovery.config';
import { PasswordRecoveryController } from './password-recovery.controller';
import { PasswordRecoveryRepo } from './password-recovery.repo';
import { PasswordRecoveryService } from './password-recovery.service';

@Module({
	imports: [
		AccountModule,
		UserModule,
		ServerMailModule,
		ConfigurationModule.register(PASSWORD_RECOVERY_CONFIG_TOKEN, PasswordRecoveryConfig),
	],
	controllers: [PasswordRecoveryController],
	providers: [PasswordRecoveryRepo, PasswordRecoveryService],
})
export class PasswordRecoveryApiModule {}
