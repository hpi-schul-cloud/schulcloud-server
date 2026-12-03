import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { Body, Controller, Get, HttpCode, Patch } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { MeResponse, UpdatePreferencesBodyParams, UpdateVisibilityBodyParams } from './dto';
import { MeUc } from './me.uc';

@ApiTags('Me')
@JwtAuthentication()
@Controller('me')
export class MeController {
	constructor(private readonly meUc: MeUc) {}

	@ApiOperation({ summary: 'Resolve jwt and response informations about the owner of the jwt.' })
	@ApiResponse({ status: 200, type: MeResponse })
	@Get()
	public async me(@CurrentUser() currentUser: ICurrentUser): Promise<MeResponse> {
		const res = await this.meUc.getMe(
			currentUser.userId,
			currentUser.schoolId,
			currentUser.accountId,
			currentUser.systemId
		);

		return res;
	}

	@ApiOperation({ summary: 'Update user preferences for the current user.' })
	@ApiResponse({ status: 204 })
	@HttpCode(204)
	@Patch('preferences')
	public async updateMePreferences(
		@CurrentUser() currentUser: ICurrentUser,
		@Body() bodyParams: UpdatePreferencesBodyParams
	): Promise<void> {
		await this.meUc.updateMeReleaseDatePreference(currentUser.userId, bodyParams.releaseDate);
	}

	@ApiOperation({ summary: 'Update whether the current user can be found by users of other schools.' })
	@ApiResponse({ status: 204 })
	@HttpCode(204)
	@Patch('visibility')
	public async updateMeVisibility(
		@CurrentUser() currentUser: ICurrentUser,
		@Body() bodyParams: UpdateVisibilityBodyParams
	): Promise<void> {
		await this.meUc.updateMeVisibility(currentUser.userId, bodyParams.discoverable);
	}
}
