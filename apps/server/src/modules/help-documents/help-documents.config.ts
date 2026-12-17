import { ConfigProperty, Configuration } from '@infra/configuration';
import { SchulcloudTheme } from '@shared/domain/types';
import { IsEnum } from 'class-validator';

export const HELP_DOCUMENTS_CONFIG_TOKEN = 'HELP_DOCUMENTS_CONFIG_TOKEN';

@Configuration()
export class HelpDocumentsConfig {
	@ConfigProperty('SC_THEME')
	@IsEnum(SchulcloudTheme)
	public scTheme!: SchulcloudTheme;
}
