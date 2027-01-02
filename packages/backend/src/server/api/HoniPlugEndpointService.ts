/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { Injectable } from '@nestjs/common';
import type { MiLocalUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { getIpHash } from '@/misc/get-ip-hash.js';
import type { Packed } from '@/misc/json-schema.js';
import { LoggerService } from '@/core/LoggerService.js';
import { HoniPlugHostCallService, parseOutput } from '@/core/honiplug/HoniPlugHostCallService.js';
import { HoniPlugRunService } from '@/core/honiplug/HoniPlugRunService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { honiPlugPermission } from '@/core/honiplug/permissions.js';
import { HoniPlugNotRun } from '@/core/honiplug/runner.js';
import type { HoniPlug } from '@/core/honiplug/plugin.js';
import { RateLimiterService } from './RateLimiterService.js';
import { Endpoint } from './endpoint-base.js';
import { ApiError } from './error.js';
import type { IEndpoint, IEndpointMeta } from './endpoints.js';
import type { OnApplicationBootstrap } from '@nestjs/common';

type DeclaredEndpoint = NonNullable<NonNullable<Packed<'HoniPlugManifest'>['server']>['endpoints']>[string];

const unavailable = {
	message: 'This plugin is not available now.',
	code: 'HONIPLUG_UNAVAILABLE',
	id: '0f6c5f0e-4a53-4b64-9d0e-6c1a9a3f2b71',
};

const busy = {
	message: 'This plugin is busy. Please try again.',
	code: 'HONIPLUG_BUSY',
	id: '6a1f0b3c-2d8e-4c97-b5a4-9e0f7c13d8a2',
	kind: 'server',
	httpStatusCode: 503,
} as const;

class HoniPlugEndpoint extends Endpoint<IEndpointMeta, { type: 'object' }> {}

/** Serves the endpoints that plugins declare */
@Injectable()
export class HoniPlugEndpointService implements OnApplicationBootstrap {
	private logger: Logger;

	constructor(
		private honiPlugService: HoniPlugService,
		private honiPlugRunService: HoniPlugRunService,
		private honiPlugHostCallService: HoniPlugHostCallService,
		private rateLimiterService: RateLimiterService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('honiplug');
	}

	/** Here, as this service is only in processes that serve the API */
	@bindThis
	public onApplicationBootstrap() {
		this.honiPlugRunService.start();
	}

	@bindThis
	public getEndpoints(): (IEndpoint & Pick<HoniPlugEndpoint, 'exec'>)[] {
		return [...this.honiPlugService.plugins.values()].flatMap(plugin =>
			Object.entries(plugin.manifest.server?.endpoints ?? {}).map(([name, endpoint]) => {
				const meta: IEndpointMeta = {
					requireCredential: endpoint.requireCredential ?? false,
					requireModerator: endpoint.requireModerator,
					requireAdmin: endpoint.requireAdmin,
					kind: endpoint.permission && honiPlugPermission(endpoint.permission, plugin.id),
					limit: endpoint.limit,
				} as IEndpointMeta;

				const { exec } = new HoniPlugEndpoint(meta, endpoint.params as { type: 'object' }, async (params, me, token, file, cleanup, ip) =>
					await this.run(plugin, name, endpoint, params, me, ip));
				return { name, meta, params: endpoint.params, exec };
			}));
	}

	private async run(plugin: HoniPlug, name: string, endpoint: DeclaredEndpoint, body: Record<string, unknown>, me: MiLocalUser | null, ip?: string | null): Promise<any> {
		const declaredError = (code: string | undefined) => {
			const error = endpoint.errors?.[code ?? ''];
			return error && new ApiError({ ...error, code: code! });
		};
		const unavailableError = declaredError(endpoint.unavailableError) ?? new ApiError(unavailable);

		const status = await this.honiPlugService.getStatus(plugin);
		const whenDisabled = endpoint.whenDisabled ?? 'reject';
		const mayRun = status.usable || whenDisabled === 'run' || (whenDisabled === 'run-if-configured' && status.config.error == null);
		if (!status.approved || !mayRun) throw unavailableError;

		// The body also has the token of the user
		const declaredParams: Record<string, { format?: string }> = endpoint.params.properties ?? {};
		const params = Object.fromEntries(Object.keys(declaredParams).filter(key => Object.hasOwn(body, key)).map(key => [key, body[key]]));

		const invocation = {
			plugin,
			status,
			caller: me,
			subjects: new Set(Object.keys(params).filter(key => declaredParams[key].format === 'misskey:id').map(key => String(params[key]))),
			isEvent: false,
			asModerator: (endpoint.requireModerator || endpoint.requireAdmin) ?? false,
		};

		if (me != null && endpoint.reachableForSec != null) {
			await this.honiPlugHostCallService.setReachable(invocation, me.id, endpoint.reachableForSec);
		}

		try {
			const reply = await this.honiPlugRunService.handleRequest(name, params, invocation);
			if (reply.ok) return parseOutput(reply.value) ?? undefined;

			const error = reply.error?.tag === 'declared' ? declaredError(reply.error.val) : null;
			if (error != null) throw error;

			this.logger.error(`Plugin "${plugin.id}": ${name} failed: ${JSON.stringify(reply.error)}`);
			throw new Error(`Plugin "${plugin.id}" failed`);
		} catch (err) {
			if (!(err instanceof HoniPlugNotRun)) throw err;

			this.logger.warn(`Plugin "${plugin.id}": ${name} was not run: ${err.message}`);
			if (err.why === 'unavailable') throw unavailableError;

			// A call that was not run is not counted
			if (endpoint.limit != null) await this.rateLimiterService.giveBack(name, me?.id ?? getIpHash(ip ?? ''));
			throw new ApiError(busy);
		}
	}
}
