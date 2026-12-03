import { ConfigProperty, Configuration } from '@infra/configuration';
import { CommaSeparatedStringToArray } from '@shared/controller/transformer/comma-separated-string-to-array.transformer';
import { ArrayNotEmpty, IsArray, IsString } from 'class-validator';

export const BOARD_IMPORT_PADLET_CONFIG_TOKEN = 'BOARD_IMPORT_PADLET_CONFIG_TOKEN';

@Configuration()
export class BoardImportPadletConfig {
	@ConfigProperty('BOARD_IMPORT_PADLET_BOARD_HOSTS')
	@CommaSeparatedStringToArray()
	@IsArray()
	@ArrayNotEmpty()
	@IsString({ each: true })
	public boardHosts: string[] = ['padlet.com', '*.padlet.com', 'padlet.org', '*.padlet.org'];
}
