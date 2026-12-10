import { Injectable, InternalServerErrorException, UnprocessableEntityException } from '@nestjs/common';
import { TypeGuard } from '@shared/common/guards';
import { EntityId } from '@shared/domain/types';
import { AxiosResponse } from 'axios';
import {
	AuthorApi,
	CreateAuthorUsingPOST200Response,
	CreateGroupUsingPOST200Response,
	CreateSessionUsingPOST200Response,
	DeleteGroupUsingPOST200Response,
	GroupApi,
	ListAuthorsOfPadUsingPOST200Response,
	ListPadsUsingPOST200Response,
	ListSessionsOfGroupUsingPOST200Response,
	PadApi,
	SessionApi,
} from './generated';
import {
	AuthorId,
	EtherpadErrorType,
	EtherpadParams,
	EtherpadResponse,
	EtherpadResponseCode,
	GroupId,
	PadId,
	Session,
	SessionId,
} from './interface';
import { EtherpadErrorLoggableException } from './loggable';
import { EtherpadResponseMapper } from './mappers';

@Injectable()
export class EtherpadClientAdapter {
	constructor(
		private readonly groupApi: GroupApi,
		private readonly sessionApi: SessionApi,
		private readonly authorApi: AuthorApi,
		private readonly padApi: PadApi
	) {}

	public async getOrCreateAuthorId(userId: EntityId, username?: string): Promise<AuthorId> {
		const response = await this.tryCreateAuthor(userId, username);
		const user = this.handleEtherpadResponse(response, { userId });

		const authorId = EtherpadResponseMapper.mapToAuthorResponse(user);

		return authorId;
	}

	private async tryCreateAuthor(
		userId: string,
		username?: string
	): Promise<AxiosResponse<CreateAuthorUsingPOST200Response>> {
		try {
			const response = await this.authorApi.createAuthorIfNotExistsForUsingPOST(userId, username);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { userId }, error);
		}
	}

	public async listPadsOfAuthor(authorId: AuthorId): Promise<PadId[]> {
		const response = await this.tryGetPadsOfAuthor(authorId);
		const pads = this.handleEtherpadResponse<ListPadsUsingPOST200Response>(response, { authorId });

		if (!TypeGuard.isDefinedObject(pads)) {
			throw new InternalServerErrorException('Etherpad listPadsOfAuthor response is not an object');
		}

		const padIds = pads?.padIDs as PadId[];

		return padIds;
	}

	private async tryGetPadsOfAuthor(authorId: AuthorId): Promise<AxiosResponse<ListPadsUsingPOST200Response>> {
		try {
			const response = await this.authorApi.listPadsOfAuthorUsingPOST(authorId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { authorId }, error);
		}
	}

	public async getOrCreateSessionId(
		groupId: GroupId,
		authorId: AuthorId,
		parentId: EntityId,
		sessionCookieExpire: Date,
		durationThreshold: number
	): Promise<SessionId> {
		const session = await this.getSessionByGroupAndAuthor(groupId, authorId);

		if (session && this.isSessionDurationSufficient(session, durationThreshold)) {
			return session.id;
		}

		const response = await this.tryCreateSession(groupId, authorId, sessionCookieExpire);
		const newSession = this.handleEtherpadResponse<CreateSessionUsingPOST200Response>(response, { parentId });

		const sessionId = EtherpadResponseMapper.mapToSessionResponse(newSession);

		return sessionId;
	}

	private isSessionDurationSufficient(session: Session, durationThreshold: number): boolean {
		const nowUnixTimestampInSeconds = Math.floor(new Date(Date.now()).getTime() / 1000);
		const timeDiff = session.validUntil - nowUnixTimestampInSeconds;
		const isDurationSufficient = timeDiff > durationThreshold;

		return isDurationSufficient;
	}

	private async tryCreateSession(
		groupId: string,
		authorId: string,
		sessionCookieExpire: Date
	): Promise<AxiosResponse<CreateSessionUsingPOST200Response>> {
		try {
			const unixTimeInSeconds = Math.floor(sessionCookieExpire.getTime() / 1000);
			const response = await this.sessionApi.createSessionUsingPOST(groupId, authorId, unixTimeInSeconds.toString());

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { authorId }, error);
		}
	}

	private async getSessionByGroupAndAuthor(groupId: GroupId, authorId: AuthorId): Promise<Session | undefined> {
		const response = await this.tryListSessionsOfAuthor(authorId);
		const etherpadSessions = this.handleEtherpadResponse<ListSessionsOfGroupUsingPOST200Response>(response, {
			authorId,
		});
		const sessions = EtherpadResponseMapper.mapEtherpadSessionsToSessions(etherpadSessions);

		const session = this.findSession(sessions, groupId, authorId);

		return session;
	}

	private findSession(sessions: Session[], groupId: string, authorId: string): Session | undefined {
		const filteredAndSortedSessions = sessions
			.filter((session) => session.groupId === groupId && session.authorId === authorId)
			.sort((sessionA, sessionB) => sessionB.validUntil - sessionA.validUntil);

		const newestSessionByGroupAndAuthor = filteredAndSortedSessions[0];

		return newestSessionByGroupAndAuthor;
	}

	public async listSessionIdsOfAuthor(authorId: AuthorId): Promise<SessionId[]> {
		const response = await this.tryListSessionsOfAuthor(authorId);
		const etherpadSessions = this.handleEtherpadResponse<ListSessionsOfGroupUsingPOST200Response>(response, {
			authorId,
		});
		const sessions = EtherpadResponseMapper.mapEtherpadSessionsToSessions(etherpadSessions);

		const sessionIds = sessions.map((session) => session.id);

		return sessionIds;
	}

	private async tryListSessionsOfAuthor(
		authorId: AuthorId
	): Promise<AxiosResponse<ListSessionsOfGroupUsingPOST200Response>> {
		try {
			const response = await this.authorApi.listSessionsOfAuthorUsingPOST(authorId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { authorId }, error);
		}
	}

	public async getOrCreateGroupId(parentId: EntityId): Promise<GroupId> {
		const groupResponse = await this.tryGetOrCreateGroup(parentId);
		const group = this.handleEtherpadResponse<CreateGroupUsingPOST200Response>(groupResponse, { parentId });

		const groupId = EtherpadResponseMapper.mapToGroupResponse(group);

		return groupId;
	}

	private async tryGetOrCreateGroup(parentId: string): Promise<AxiosResponse<CreateGroupUsingPOST200Response>> {
		try {
			const response = await this.groupApi.createGroupIfNotExistsForUsingPOST(parentId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { parentId }, error);
		}
	}

	public async getOrCreateEtherpadId(groupId: GroupId, parentId: EntityId): Promise<PadId> {
		let padId: PadId | undefined;

		padId = await this.getPadId(groupId, parentId);

		if (!padId) {
			const padResponse = await this.tryCreateEtherpad(groupId, parentId);
			const pad = this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(padResponse, { parentId });

			padId = EtherpadResponseMapper.mapToPadResponse(pad);
		}

		return padId;
	}

	// Resolves with undefined when the pad exists.
	public async createEtherpad(groupId: GroupId, parentId: EntityId): Promise<PadId | undefined> {
		const padResponse = await this.tryCreateEtherpad(groupId, parentId);
		if (this.isPadExistsResponse(padResponse)) {
			return undefined;
		}

		const pad = this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(padResponse, { parentId });
		const padId = EtherpadResponseMapper.mapToPadResponse(pad);

		return padId;
	}

	private isPadExistsResponse(response: AxiosResponse<DeleteGroupUsingPOST200Response>): boolean {
		const { code, message } = response.data;
		const isPadExists = code === EtherpadResponseCode.BAD_REQUEST && message === 'padName does already exist';

		return isPadExists;
	}

	// Replaces the content of the pad.
	public async setHtml(padId: PadId, html: string): Promise<void> {
		const response = await this.trySetHtml(padId, html);
		if (response.data.code === EtherpadResponseCode.BAD_REQUEST) {
			throw new UnprocessableEntityException('Etherpad does not accept the HTML');
		}

		this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(response, { padId });
	}

	private async trySetHtml(padId: PadId, html: string): Promise<AxiosResponse<DeleteGroupUsingPOST200Response>> {
		try {
			// The HTML is in the body of the request. As a query parameter, it would be part of the URL in access logs.
			const response = await this.padApi.setHTMLUsingPOST(padId, undefined, undefined, {
				data: new URLSearchParams({ html }),
			});

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { padId }, error);
		}
	}

	private async tryCreateEtherpad(
		groupId: string,
		parentId: string
	): Promise<AxiosResponse<DeleteGroupUsingPOST200Response>> {
		try {
			const response = await this.groupApi.createGroupPadUsingPOST(groupId, parentId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { groupId }, error);
		}
	}

	private async getPadId(groupId: GroupId, parentId: EntityId): Promise<PadId | undefined> {
		const padsResponse = await this.tryListPads(groupId);
		const pads = this.handleEtherpadResponse<ListPadsUsingPOST200Response>(padsResponse, { parentId });

		const padId = pads?.padIDs?.find((id: string) => id.includes(`${groupId}$${parentId}`));

		return padId;
	}

	private async tryListPads(groupId: string): Promise<AxiosResponse<ListPadsUsingPOST200Response>> {
		try {
			const response = await this.groupApi.listPadsUsingPOST(groupId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { groupId }, error);
		}
	}

	public async deleteGroup(groupId: GroupId): Promise<void> {
		const response = await this.tryDeleteGroup(groupId);

		try {
			this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(response, { groupId });
		} catch (error) {
			this.throwIfValidError(error);
		}
	}

	private throwIfValidError(error: unknown): void {
		// If the session does not exist, we can ignore the error. See https://github.com/ether/etherpad-lite/issues/5798
		if (this.isSessionDoesNotExistError(error)) {
			return;
		}

		throw error;
	}

	private isSessionDoesNotExistError(error: unknown): boolean {
		return !!(
			error instanceof EtherpadErrorLoggableException &&
			error.getLogMessage().type === String(EtherpadErrorType.BAD_REQUEST) &&
			error?.cause?.toString().includes('sessionID does not exist')
		);
	}

	private async tryDeleteGroup(groupId: string): Promise<AxiosResponse<DeleteGroupUsingPOST200Response>> {
		try {
			const response = await this.groupApi.deleteGroupUsingPOST(groupId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { groupId }, error);
		}
	}

	public async listAuthorsOfPad(padId: PadId): Promise<AuthorId[]> {
		const response = await this.tryGetAuthorsOfPad(padId);
		const authors = this.handleEtherpadResponse<ListAuthorsOfPadUsingPOST200Response>(response, { padId });

		if (!TypeGuard.isDefinedObject(authors)) {
			throw new InternalServerErrorException('Etherpad listAuthorsOfPad response is not an object');
		}

		const authorIds = authors?.authorIDs as AuthorId[];

		return authorIds;
	}

	private async tryGetAuthorsOfPad(padId: PadId): Promise<AxiosResponse<ListAuthorsOfPadUsingPOST200Response>> {
		try {
			const response = await this.padApi.listAuthorsOfPadUsingPOST(padId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { padId }, error);
		}
	}

	public async deleteSession(sessionId: SessionId): Promise<void> {
		const response = await this.tryDeleteSession(sessionId);
		this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(response, { sessionId });
	}

	private async tryDeleteSession(sessionId: SessionId): Promise<AxiosResponse<DeleteGroupUsingPOST200Response>> {
		try {
			const response = await this.sessionApi.deleteSessionUsingPOST(sessionId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { sessionId }, error);
		}
	}

	public async deletePad(padId: EntityId): Promise<DeleteGroupUsingPOST200Response | undefined> {
		const response = await this.tryDeletePad(padId);
		const responseData = this.handleEtherpadResponse<DeleteGroupUsingPOST200Response>(response, { padId });

		return responseData;
	}

	private async tryDeletePad(padId: PadId): Promise<AxiosResponse<DeleteGroupUsingPOST200Response>> {
		try {
			const response = await this.padApi.deletePadUsingPOST(padId);

			return response;
		} catch (error) {
			throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.CONNECTION_ERROR, { padId }, error);
		}
	}

	private handleEtherpadResponse<T extends EtherpadResponse>(
		axiosResponse: AxiosResponse<T>,
		payload: EtherpadParams
	): T['data'] {
		const response = axiosResponse.data;

		switch (response.code) {
			case EtherpadResponseCode.OK:
				return response.data;
			case EtherpadResponseCode.BAD_REQUEST:
				throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.BAD_REQUEST, payload, response);
			case EtherpadResponseCode.INTERNAL_ERROR:
				throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.INTERNAL_ERROR, payload, response);
			case EtherpadResponseCode.FUNCTION_NOT_FOUND:
				throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.FUNCTION_NOT_FOUND, payload, response);
			case EtherpadResponseCode.WRONG_API_KEY:
				throw EtherpadResponseMapper.mapResponseToException(EtherpadErrorType.WRONG_API_KEY, payload, response);
			default:
				throw new InternalServerErrorException('Etherpad response code unknown');
		}
	}
}
