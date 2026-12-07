import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import { Body, Controller, Param, Patch } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { AdminApiUserRolesBodyParams, AdminApiUserParams } from './dto';
import { AdminApiUserUc } from './admin-api-user.uc';

@ApiTags('AdminApiUsers')
@JwtAuthentication()
@Controller('/admin/users')
export class AdminApiUserRolesController {
	constructor(private readonly uc: AdminApiUserUc) {}

	@Patch(':id/roles')
	@ApiOperation({ summary: 'update a user roles as a superhero' })
	public async updateUserRoles(
		@CurrentUser() currentUser: ICurrentUser,
		@Param() params: AdminApiUserParams,
		@Body() body: AdminApiUserRolesBodyParams
	): Promise<void> {
		await this.uc.updateUserRoles(params.id, currentUser.userId, body.roleNames);
	}
}
