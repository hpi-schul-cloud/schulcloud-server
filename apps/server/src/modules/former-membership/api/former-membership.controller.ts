import { CurrentUser, ICurrentUser, JwtAuthentication } from '@infra/auth-guard';
import {
	Controller,
	Delete,
	ForbiddenException,
	Get,
	HttpCode,
	HttpStatus,
	NotFoundException,
	Param,
	Post,
} from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { ApiValidationError } from '@shared/common/error';
import { RequestTimeout } from '@shared/common/decorators/timeout.decorator';
import {
	FORMER_MEMBERSHIP_INCOMING_REQUEST_TIMEOUT_TRANSFER_ALL_API_KEY,
	FORMER_MEMBERSHIP_INCOMING_REQUEST_TIMEOUT_TRANSFER_API_KEY,
} from '../timeout.config';
import {
	FormerMembershipListItemResponse,
	FormerMembershipUrlParams,
	TransferAllFormerMembershipsResponse,
	TransferFormerMembershipResponse,
} from './dto';
import { FormerMembershipUc } from './former-membership.uc';

@ApiTags('FormerMembership')
@JwtAuthentication()
@Controller('users/me/former-memberships')
export class FormerMembershipController {
	constructor(private readonly formerMembershipUc: FormerMembershipUc) {}

	@ApiOperation({
		summary: "List the current user's own former course/room memberships available to transfer.",
	})
	@ApiResponse({ status: 200, type: [FormerMembershipListItemResponse] })
	@ApiResponse({ status: 403, type: ForbiddenException })
	@Get()
	public async list(@CurrentUser() currentUser: ICurrentUser): Promise<FormerMembershipListItemResponse[]> {
		return await this.formerMembershipUc.list(currentUser.userId);
	}

	@ApiOperation({
		summary: "Transfer a former course/room membership directly into the current user's new school.",
	})
	@ApiResponse({ status: 200, type: TransferFormerMembershipResponse })
	@ApiResponse({ status: 400, type: ApiValidationError })
	@ApiResponse({ status: 403, type: ForbiddenException })
	@ApiResponse({ status: 404, type: NotFoundException })
	@RequestTimeout(FORMER_MEMBERSHIP_INCOMING_REQUEST_TIMEOUT_TRANSFER_API_KEY)
	@Post(':type/:refId/transfer')
	@HttpCode(HttpStatus.OK)
	public async transfer(
		@CurrentUser() currentUser: ICurrentUser,
		@Param() params: FormerMembershipUrlParams
	): Promise<TransferFormerMembershipResponse> {
		return await this.formerMembershipUc.transfer(currentUser.userId, params.type, params.refId);
	}

	@ApiOperation({
		summary: "Bulk transfer all former course and room memberships into the current user's new school.",
	})
	@ApiResponse({ status: 200, type: TransferAllFormerMembershipsResponse })
	@RequestTimeout(FORMER_MEMBERSHIP_INCOMING_REQUEST_TIMEOUT_TRANSFER_ALL_API_KEY)
	@ApiResponse({ status: 403, type: ForbiddenException })
	@Post('transfer-all')
	@HttpCode(HttpStatus.OK)
	public async transferAll(@CurrentUser() currentUser: ICurrentUser): Promise<TransferAllFormerMembershipsResponse> {
		return await this.formerMembershipUc.transferAll(currentUser.userId);
	}

	@ApiOperation({
		summary: 'Discard a former course/room membership of the current user without transferring.',
	})
	@ApiResponse({ status: 204 })
	@ApiResponse({ status: 400, type: ApiValidationError })
	@ApiResponse({ status: 403, type: ForbiddenException })
	@ApiResponse({ status: 404, type: NotFoundException })
	@Delete(':type/:refId')
	@HttpCode(HttpStatus.NO_CONTENT)
	public async discard(
		@CurrentUser() currentUser: ICurrentUser,
		@Param() params: FormerMembershipUrlParams
	): Promise<void> {
		await this.formerMembershipUc.discard(currentUser.userId, params.type, params.refId);
	}
}
