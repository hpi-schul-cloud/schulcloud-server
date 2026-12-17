import { ConfigProperty, Configuration } from '@infra/configuration';
import { StringToBoolean } from '@shared/controller/transformer';
import { IsBoolean, IsString } from 'class-validator';

export const PASSWORD_RECOVERY_CONFIG_TOKEN = 'PASSWORD_RECOVERY_CONFIG_TOKEN';

@Configuration()
export class PasswordRecoveryConfig {
	@ConfigProperty('HOST')
	@IsString()
	public host!: string;

	@ConfigProperty('SC_TITLE')
	@IsString()
	public title = 'dBildungscloud';

	@ConfigProperty('SMTP_SENDER')
	@IsString()
	public sender = 'noreply@dbildungscloud.de';

	@ConfigProperty('BLOCK_DISPOSABLE_EMAIL_DOMAINS')
	@StringToBoolean()
	@IsBoolean()
	public blockDisposableEmail = false;
}
