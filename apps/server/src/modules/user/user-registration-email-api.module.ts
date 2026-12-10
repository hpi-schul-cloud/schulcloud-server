import { AccountModule } from '@modules/account';
import { Module } from '@nestjs/common';
import { UserRegistrationEmailController } from './api/user-registration-email.controller';
import { UserRegistrationEmailUc } from './api/user-registration-email.uc';

@Module({
	imports: [AccountModule],
	controllers: [UserRegistrationEmailController],
	providers: [UserRegistrationEmailUc],
})
export class UserRegistrationEmailApiModule {}

export {
	UserRegistrationEmailUc,
	type RegistrationEmailFeathersApp,
	type RegistrationEmailUser,
} from './api/user-registration-email.uc';
