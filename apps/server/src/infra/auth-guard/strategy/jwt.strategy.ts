import { type JwtWhitelistAdapter } from '@infra/jwt-whitelist';
import { UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { JwtExtractor } from '@shared/common/utils';
import { type Request } from 'express';
import { Strategy } from 'passport-jwt';
import { type JwtAuthGuardConfig } from '../config';
import { type ICurrentUser, type JwtPayload } from '../interface';
import { CurrentUserBuilder, JwtStrategyOptionsFactory } from '../mapper';

export class JwtStrategy extends PassportStrategy(Strategy) {
	constructor(
		private readonly jwtWhitelistAdapter: JwtWhitelistAdapter,
		config: JwtAuthGuardConfig
	) {
		const strategyOptions = JwtStrategyOptionsFactory.build(JwtExtractor.extractJwtFromRequest, config);

		super({ ...strategyOptions, passReqToCallback: true });
	}

	public async validate(request: Request, payload: JwtPayload): Promise<ICurrentUser> {
		const { accountId, jti } = payload;
		// check user exists
		try {
			// TODO: check user/account is active and has one role
			// Background GET requests must validate the session without extending its inactivity timeout.
			const backgroundRequest = request.method === 'GET' && request.headers['x-sc-background-request'] === 'true';
			await this.jwtWhitelistAdapter.isWhitelisted(accountId, jti, !backgroundRequest);
			const currentUserBuilder = new CurrentUserBuilder(payload)
				.asExternalUser(payload.isExternalUser)
				.withExternalSystem(payload.systemId)
				.asUserSupporter(payload.support)
				.asServiceAccount(payload.isServiceAccount);

			const currentUser = currentUserBuilder.build();

			return currentUser;
		} catch (err) {
			throw new UnauthorizedException('Unauthorized.', { cause: err as Error });
		}
	}
}
