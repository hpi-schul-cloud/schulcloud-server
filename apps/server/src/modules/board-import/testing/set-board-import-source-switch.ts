import { RuntimeConfigService } from '@infra/runtime-config';
import { EntityManager } from '@mikro-orm/mongodb';
import { type INestApplication } from '@nestjs/common';
import { BoardImportSourceService } from '../domain';

export const setBoardImportSourceSwitch = async (
	app: INestApplication,
	sourceType: string,
	isEnabled: boolean
): Promise<void> => {
	const runtimeConfigService = app.get(RuntimeConfigService);
	const switchKey = app.get(BoardImportSourceService).getSwitchKey(sourceType);
	const value = await runtimeConfigService.getByKey(switchKey);
	value.setValue(isEnabled);
	await runtimeConfigService.save(value);
	app.get(EntityManager).clear();
};
