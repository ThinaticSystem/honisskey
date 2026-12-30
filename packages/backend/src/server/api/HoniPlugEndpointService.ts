/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The endpoints that manifests declare, as endpoints of the API: what is checked before the code of a plugin is
// given a request, and what is answered for what came of it.

import { Injectable } from '@nestjs/common';
import type { MiLocalUser } from '@/models/User.js';
import { bindThis } from '@/decorators.js';
import type { Invocation, Plugin } from '@/core/honiplug/calls/invocation.js';
import { HoniPlugHostCallService } from '@/core/honiplug/calls/HoniPlugHostCallService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import type { PluginEndpointDeclaration, PluginManifest } from '@/core/honiplug/manifest/manifest.js';
import { pluginPermission } from '@/core/honiplug/manifest/permission-names.js';
import { validatorsOf } from '@/core/honiplug/manifest/validators.js';
import { pickDeclared, type ValueSchema } from '@/core/honiplug/manifest/value-schema.js';
import { messageOf } from '@/core/honiplug/misc/error.js';
import { isObject } from '@/core/honiplug/misc/json.js';
import { admitOutput, inputProblem } from '@/core/honiplug/misc/measure.js';
import { HoniPlugLoggerService } from '@/core/honiplug/HoniPlugLoggerService.js';
import type { PluginStatus } from '@/core/honiplug/HoniPlugStateService.js';
import { permitFrom } from '@/core/honiplug/runtime/permit.js';
import { PluginNotRun, type PluginReply } from '@/core/honiplug/runtime/runner.js';
import { Endpoint } from './endpoint-base.js';
import { ApiError } from './error.js';
import type { IEndpoint } from './endpoints.js';

type ServedEndpoint = IEndpoint & { exec: Endpoint<any, any>['exec'] };

type Declared = {
	plugin: Plugin;
	name: string;
	declared: PluginEndpointDeclaration;
	meta: ReturnType<typeof metaOf>;
};

class PluginEndpoint extends Endpoint<any, any> {}

const unavailableFallback = {
	message: 'This feature is not available on this server.',
	code: 'PLUGIN_UNAVAILABLE',
	id: '0f6c5f0e-4a53-4b64-9d0e-6c1a9a3f2b71',
};

/** Every instance is at work, or something else passes: answered before any error a plugin declared for not being available */
export const pluginBusy = {
	/** No code ran for the call: it does not count against the rate limit of the endpoint */
	notRun: true,
	message: 'This feature is busy. Please try again.',
	code: 'PLUGIN_BUSY',
	id: '6a1f0b3c-2d8e-4c97-b5a4-9e0f7c13d8a2',
	kind: 'server' as const,
	httpStatusCode: 503,
};

/** As core answers a param that does not fit */
const tooLarge = (reason: string) => new ApiError({
	message: 'Invalid param.',
	code: 'INVALID_PARAM',
	id: '3d81ceae-475f-4600-b2a8-2bc116157532',
}, { reason });

function metaOf(pluginId: string, declared: PluginEndpointDeclaration) {
	const errors: Record<string, { code: string; id: string; message: string }> = Object.fromEntries(
		Object.entries(declared.errors ?? {}).map(([code, { id, message }]) => [code, { code, id, message }]));

	return {
		tags: [`plugin:${pluginId}`],
		requireCredential: declared.requireCredential ?? false,
		requireModerator: declared.requireModerator ?? false,
		requireAdmin: declared.requireAdmin ?? false,
		...(declared.permission ? { kind: pluginPermission(declared.permission, pluginId) } : {}),
		...(declared.limit ? { limit: { duration: declared.limit.durationMs, max: declared.limit.max } } : {}),
		errors,
	};
}

const declaredError = ({ meta }: Declared, code: string | undefined): ApiError | null =>
	code !== undefined && Object.hasOwn(meta.errors, code) ? new ApiError(meta.errors[code]) : null;

/** The declared error to answer with when an endpoint may not run */
const unavailable = (endpoint: Declared): ApiError =>
	declaredError(endpoint, endpoint.declared.unavailableError) ?? new ApiError(unavailableFallback);

/** `whenDisabled` is about a plugin that an admin turned on once: before that, nothing of it runs */
function mayRun({ whenDisabled = 'reject' }: PluginEndpointDeclaration, status: PluginStatus): boolean {
	if (!status.approved || status.failure != null) return false;
	if (whenDisabled === 'reject') return status.usable;
	return whenDisabled === 'run' || status.configured;
}

/** The user ids that the params name */
function subjectsOf(schema: Record<string, unknown>, params: Record<string, unknown>): Set<string> {
	const properties = (schema.properties ?? {}) as Record<string, { format?: string }>;
	return new Set(Object.entries(properties)
		.filter(([name, field]) => field.format === 'misskey:id' && typeof params[name] === 'string')
		.map(([name]) => params[name] as string));
}

@Injectable()
export class HoniPlugEndpointService {
	constructor(
		private honiplugService: HoniPlugService,
		private honiPlugHostCallService: HoniPlugHostCallService,
		private honiPlugLoggerService: HoniPlugLoggerService,
	) {
	}

	/**
	 * The endpoints of every plugin that is loaded. `reserved` is the first path segment of each core endpoint (and of
	 * each admin one): from now on a plugin with such an id is not loaded
	 */
	@bindThis
	public all(reserved: Iterable<string>): ServedEndpoint[] {
		this.honiplugService.reserve(reserved);
		return this.honiplugService.loaded().flatMap(plugin => Object.entries(plugin.manifest.endpoints ?? {})
			.map(([name, declared]) => this.served({ plugin, name, declared, meta: metaOf(plugin.manifest.id, declared) })));
	}

	private served(endpoint: Declared): ServedEndpoint {
		const { plugin: { manifest }, name, declared, meta } = endpoint;

		// Only checks the params, and gives back what it checked: what answers is `answer` below
		const checking = new PluginEndpoint(meta, structuredClone(declared.params) as never, (async (params: Record<string, unknown>) => params) as never, () => {
			const built = validatorsOf(manifest);
			if (!built.ok) throw new Error(built.error);
			return built.validators.params.get(name)!;
		});

		const exec: Endpoint<any, any>['exec'] = async (...args) => {
			// Core keeps the request's body for its error log: the login token does not stay in it
			if (isObject(args[0])) delete args[0].i;

			// Read once for the whole request: a permit of it still ends in time after a revocation (runtime/permit.ts)
			const status = await this.readStatus(manifest);

			// The params are not even validated before an admin approved the plugin
			if (!status.approved) throw unavailable(endpoint);

			// Before the validator reads the body: a visitor chooses its size, the plugin what checking it costs
			const problem = inputProblem(args[0]);
			if (problem != null) throw tooLarge(problem);

			return this.answer(endpoint, status, await checking.exec(...args), args[1]);
		};

		return { name, meta, params: declared.params as never, exec } as never;
	}

	private async readStatus(manifest: PluginManifest): Promise<PluginStatus> {
		try {
			return await this.honiplugService.readStatus(manifest);
		} catch (err) {
			// Not known to be turned off: a screen that took it for that would end what goes on
			this.honiPlugLoggerService.write(manifest.id, 'error', `Plugin "${manifest.id}": the approval could not be read: ${messageOf(err)}`);
			throw new ApiError(pluginBusy);
		}
	}

	/** `body` is the request's body: it holds the login token (`i`) and whatever else a client sent */
	private async answer(endpoint: Declared, status: PluginStatus, body: Record<string, unknown>, me: MiLocalUser | null): Promise<unknown> {
		const { plugin: { manifest }, name, declared } = endpoint;
		const params = pickDeclared(declared.params as ValueSchema, body) as Record<string, unknown>;
		if (!mayRun(declared, status)) throw unavailable(endpoint);

		if (me != null && declared.reachableForSec != null) {
			await this.honiPlugHostCallService.markReachable(manifest.id, me.id, status.revocations, declared.reachableForSec);
		}

		const reply = await this.run(endpoint, params, {
			manifest,
			status,
			caller: me,
			subjects: subjectsOf(declared.params, params),
			event: null,
			asModerator: (declared.requireModerator ?? false) || (declared.requireAdmin ?? false),
		});
		if (!reply.ok) throw this.failureOf(endpoint, reply);

		const admitted = admitOutput('result', reply.value);
		if (admitted.ok) return admitted.value ?? undefined;

		this.honiPlugLoggerService.write(manifest.id, 'error', `Plugin "${manifest.id}" answered ${name} with what is refused: ${admitted.problem}`);
		throw new Error(`Plugin "${manifest.id}" failed`);
	}

	private async run(endpoint: Declared, params: Record<string, unknown>, invocation: Invocation): Promise<PluginReply> {
		const { plugin: { manifest: { id }, runtime }, name } = endpoint;
		try {
			// NOTE: only a plugin with a component has endpoints (the registry refuses others)
			return await runtime!.call('handleRequest', [name, invocation.caller?.id, JSON.stringify(params)], invocation, { permit: permitFrom(invocation.status) });
		} catch (err) {
			// `PluginNotRun`: the code did not start. Anything else is a fault of the runner, and whether it started is
			// not known. A screen takes the unavailable answer for the end of what goes on, so that is only given for a
			// plugin that is revoked or cannot run. What may work a moment later can be sent again when no code ran
			const what = err instanceof PluginNotRun ? 'cannot run' : 'was not answered by its runner';
			this.honiPlugLoggerService.write(id, 'error', `Plugin "${id}" ${what}: ${messageOf(err)}`);

			if (this.honiplugService.isClosed()) throw new ApiError(pluginBusy);
			if (!(err instanceof PluginNotRun)) throw new Error(`Plugin "${id}" failed`);
			throw err.why === 'unavailable' || err.why === 'revoked' ? unavailable(endpoint) : new ApiError(pluginBusy);
		}
	}

	/** What a request is answered with whose code started and failed */
	private failureOf(endpoint: Declared, reply: Extract<PluginReply, { ok: false }>): Error {
		const { plugin: { manifest: { id } }, name } = endpoint;
		const failure = reply.error as { tag?: string; val?: string } | null | undefined;
		const declared = failure?.tag === 'declared' ? declaredError(endpoint, failure.val) : null;
		if (declared !== null) return declared;

		// The detail stays in the log: it can hold what the plugin knows about others, and paths of the server
		this.honiPlugLoggerService.writeFailure(id, name, reply);
		return new Error(`Plugin "${id}" failed`);
	}
}
