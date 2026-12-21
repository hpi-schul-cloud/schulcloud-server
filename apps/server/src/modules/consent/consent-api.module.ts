import { Module } from '@nestjs/common';
import { ConsentDocumentController, ConsentDocumentUc } from './api';
import { ConsentModule } from './consent.module';

@Module({
	imports: [ConsentModule],
	controllers: [ConsentDocumentController],
	providers: [ConsentDocumentUc],
})
export class ConsentApiModule {}
