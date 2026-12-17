import { ConfigProperty, Configuration } from '@infra/configuration';
import { StringToBoolean } from '@shared/controller/transformer';
import { IsBoolean, IsString } from 'class-validator';

export const SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN = 'SCHOOL_USER_ADMINISTRATION_CONFIG_TOKEN';

@Configuration()
export class SchoolUserAdministrationConfig {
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
	public blockDisposableEmail: boolean = false;
}
