import { Injectable } from '@nestjs/common';
import { MetaTagExtractorApi, type MetaTagExtractorResponse } from '../generated';
import { AdapterUtils } from './adapter.utils';

@Injectable()
export class MetaTagsClientAdapter {
	constructor(private readonly metaTagExtractorApi: MetaTagExtractorApi) {}

	public async getMetaTags(jwt: string, url: string, timeoutMs?: number): Promise<MetaTagExtractorResponse> {
		const response = await this.metaTagExtractorApi.metaTagExtractorControllerGetMetaTags(
			{ url },
			{ ...AdapterUtils.createAxiosConfigForJwt(jwt), timeout: timeoutMs }
		);

		return response.data;
	}
}
