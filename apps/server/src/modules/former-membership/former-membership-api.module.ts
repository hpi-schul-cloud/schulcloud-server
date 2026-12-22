import { RegisterTimeoutConfig } from '@core/interceptor/register-timeout-config.decorator';
import { ConfigurationModule } from '@infra/configuration';
import { AuthorizationModule } from '@modules/authorization';
import { CourseModule } from '@modules/course';
import { GroupModule } from '@modules/group';
import { LearnroomModule } from '@modules/learnroom';
import { RoomModule } from '@modules/room';
import { RoomMembershipModule } from '@modules/room-membership';
import { SagaModule } from '@modules/saga';
import { USER_PUBLIC_API_CONFIG_TOKEN, UserModule, UserPublicApiConfig } from '@modules/user';
import { Module } from '@nestjs/common';
import { FormerMembershipController, FormerMembershipUc } from './api';
import { SchoolMaterialTransferRequestRepo } from './repo';
import { FORMER_MEMBERSHIP_TIMEOUT_CONFIG_TOKEN, FormerMembershipTimeoutConfig } from './timeout.config';

@RegisterTimeoutConfig(FORMER_MEMBERSHIP_TIMEOUT_CONFIG_TOKEN)
@Module({
	imports: [
		AuthorizationModule,
		UserModule,
		CourseModule,
		GroupModule,
		RoomModule,
		RoomMembershipModule,
		LearnroomModule,
		SagaModule,
		ConfigurationModule.register(USER_PUBLIC_API_CONFIG_TOKEN, UserPublicApiConfig),
		ConfigurationModule.register(FORMER_MEMBERSHIP_TIMEOUT_CONFIG_TOKEN, FormerMembershipTimeoutConfig),
	],
	controllers: [FormerMembershipController],
	providers: [FormerMembershipUc, SchoolMaterialTransferRequestRepo],
	exports: [FormerMembershipUc, SchoolMaterialTransferRequestRepo],
})
export class FormerMembershipApiModule {}
