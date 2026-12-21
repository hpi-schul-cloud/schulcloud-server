// This import must come before @feathersjs/express to ensure type augmentation
// for RouteLookup is available. See: https://github.com/feathersjs/feathers/discussions/3351
import '@feathersjs/transport-commons';
import { Application } from '@feathersjs/express';
import { ImATeapotException, Inject, Injectable, Scope } from '@nestjs/common';
import { REQUEST } from '@nestjs/core';
import { Request } from 'express';

export interface FeathersService {
	/**
	 *
	 * @param id
	 * @param params
	 * @deprecated Access legacy feathers service get method
	 */
	get(id: string, params?: FeathersServiceParams): Promise<FeathersServiceResponse>;
	/**
	 *
	 * @param params
	 * @deprecated Access legacy feathers service find method
	 */
	find(params?: FeathersServiceParams): Promise<FeathersServiceResponse>;
	/**
	 *
	 * @deprecated
	 */
	create(data?: FeathersServiceParams, params?: FeathersServiceParams): Promise<FeathersServiceResponse>;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FeathersServiceParams = Record<string, any>;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type FeathersServiceResponse = Record<string, any> | any[];

/**
 * This Service gives access to legacy feathers services. It is request based injected.
 * IMPORTANT: Introduce strong typing immediately when using this modules service.
 */
@Injectable({ scope: Scope.REQUEST })
export class FeathersServiceProvider {
	constructor(@Inject(REQUEST) private request: Request) {}

	/**
	 * @deprecated Avoid adding new Nest dependencies on Feathers services. Prefer moving the required V1 behavior into Nest;
	 * most V1 functionality can be replaced there directly. Keep this bridge only as a temporary exception when that
	 * migration is unusually difficult, for example because other Feathers services still depend on the implementation.
	 */
	public getService(path: string): FeathersService {
		const feathersApp = this.request.app.get('feathersApp') as Application;
		if (feathersApp == null) {
			// missing a feathers instance defined in module definition
			// see main.ts how it might work
			// sample: nestExpress.set('feathersApp', feathersExpress);
			throw new ImATeapotException('this action requires a feathers instance available');
		}
		const service = feathersApp.service(path) as FeathersService;
		return service;
	}
}
