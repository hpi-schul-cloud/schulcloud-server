import { FeathersModule } from '@infra/feathers';
import { Module } from '@nestjs/common';
import { PasswordRecoveryController } from './password-recovery.controller';

@Module({
	imports: [FeathersModule],
	controllers: [PasswordRecoveryController],
})
export class PasswordRecoveryApiModule {}
