import { ConfigurationModule } from '@infra/configuration';
import { AccountModule } from '@modules/account';
import { AuthorizationModule } from '@modules/authorization';
import { RoleModule } from '@modules/role';
import { SchoolModule } from '@modules/school';
import { ServerMailModule } from '@modules/serverDynamicModuleWrappers/server-mail.module';
import { Module } from '@nestjs/common';
import {
	SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN,
	SchoolUserAdministrationConfig,
} from './api/school-user-administration.config';
import { SchoolUserAdministrationUc } from './api/school-user-administration.uc';
import { UserRegistrationEmailController } from './api/user-registration-email.controller';
import { UserRegistrationEmailUc } from './api/user-registration-email.uc';
import { UserModule } from './user.module';

@Module({
	imports: [
		AccountModule,
		AuthorizationModule,
		RoleModule,
		SchoolModule,
		ServerMailModule,
		UserModule,
		ConfigurationModule.register(SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN, SchoolUserAdministrationConfig),
	],
	controllers: [UserRegistrationEmailController],
	providers: [SchoolUserAdministrationUc, UserRegistrationEmailUc],
})
export class UserRegistrationEmailApiModule {}
