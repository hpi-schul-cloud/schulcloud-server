import {
	SESSION_VALKEY_CLIENT_CONFIG_TOKEN,
	ValkeyClientModule,
	ValkeyClientSessionConfig,
} from '@infra/valkey-client';
import { Module } from '@nestjs/common';
import { JWT_WHITELIST_VALKEY_CLIENT } from './jwt-whitelist.constants';

// Static module identity keeps all JWT consumers on the same connection in this Nest application.
@Module({
	imports: [
		ValkeyClientModule.register({
			clientInjectionToken: JWT_WHITELIST_VALKEY_CLIENT,
			configInjectionToken: SESSION_VALKEY_CLIENT_CONFIG_TOKEN,
			configConstructor: ValkeyClientSessionConfig,
		}),
	],
	exports: [ValkeyClientModule],
})
export class JwtWhitelistStorageModule {}
