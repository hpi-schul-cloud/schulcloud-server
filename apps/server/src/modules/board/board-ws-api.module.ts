import { ConfigurationModule } from '@infra/configuration';
import { ErrorModule } from '@infra/error';
import { LoggerModule } from '@infra/logger';
import { AuthorizationModule } from '@modules/authorization';
import { BoardContextApiHelperModule } from '@modules/board-context';
import { CourseModule } from '@modules/course';
import { RoomModule } from '@modules/room';
import { RoomMembershipModule } from '@modules/room-membership';
import { UserModule } from '@modules/user';
import { forwardRef, Module } from '@nestjs/common';
import { BOARD_CONFIG_TOKEN, BoardConfig } from './board.config';
import { BoardModule } from './board.module';
import { BoardCollaborationGateway } from './gateway/board-collaboration.gateway';
import { MetricsService } from './metrics/metrics.service';
import { BoardCollaborationTicketModule } from './ticket';
import { BoardUc, CardUc, ColumnUc, ElementUc } from './uc';

@Module({
	imports: [
		ConfigurationModule.register(BOARD_CONFIG_TOKEN, BoardConfig),
		BoardModule,
		CourseModule,
		forwardRef(() => AuthorizationModule),
		ErrorModule,
		LoggerModule,
		UserModule,
		RoomMembershipModule,
		RoomModule,
		BoardContextApiHelperModule,
		BoardCollaborationTicketModule,
	],
	providers: [BoardCollaborationGateway, CardUc, ColumnUc, ElementUc, BoardUc, MetricsService],
	exports: [],
})
export class BoardWsApiModule {}
