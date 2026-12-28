/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// HoniPlug: turns manifests into API endpoints, stream channels and timers, runs the WASM components,
// and implements the host interfaces (WIT `honiplug:host`). Nothing here knows what a plugin is for.
//
// Every host function that concerns a user is bound to the invocation: the component can only name the caller,
// user ids that came in as validated params or with a core event, and users who recently used the plugin.
//
// A plugin receives only what it declares: request params, config values and user settings are picked out by
// its schemas, and errors of the host's own parts are not passed on.
//
// A plugin that keeps failing is halted: stored, so that no process runs it until an admin has it tried again or
// another component or version is installed, and administrators are told (plugin-failures.ts, plugin-halt.ts).
//
// No code of a plugin runs before an admin has approved what it is (by turning it on). Once approved, turning
// it off leaves only what the manifest declares for that state (`whenDisabled`, timers, core events).
// Revoking the approval leaves nothing.

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { In } from 'typeorm';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/Meta.js';
import type { Config } from '@/config.js';
import type { MiLocalUser, MiUser } from '@/models/User.js';
import type { BlockingsRepository, UsersRepository } from '@/models/_.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { HttpRequestService } from '@/core/HttpRequestService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import { Endpoint } from '@/server/api/endpoint-base.js';
import { ApiError } from '@/server/api/error.js';
import type { IEndpoint } from '@/server/api/endpoints.js';
import { afterTurnOffOf, approvalSubject, clientCodeAllowed, clientSummaryOf, componentHash, installedPlugins, isPluginId, outboundOf, pluginCacheRoot, pluginFiles, pluginsDir, reloadInstalledPlugins, reserveIds, type PluginEndpointDeclaration, type PluginManifest } from './plugin-registry.js';
import { configDigestOf, effectiveConfig, requirementsOf, withoutSecretValues } from './plugin-config.js';
import { effectivePlacement, isOrdered, orderDigestOf, orderOf, placementDigestOf } from './plugin-placement.js';
import { canonicalJson, isObject, pickDeclared, secretFields, type ValueSchema } from './plugin-schema.js';
import { admitOutput, BUDGET, inputProblem } from './plugin-budget.js';
import { rangeWithin } from './plugin-index.js';
import { prepareValidators, validatorsOf } from './plugin-validators.js';
import { LogBudget, oneLine } from './plugin-log.js';
import { HoniPlugError } from './plugin-error.js';
import { isServerSide, ServerHealth } from './plugin-failures.js';
import { haltNotice, haltReason } from './plugin-halt.js';
import { PluginStateService, reviewDigest, type PluginStatus, type Revoked } from './PluginStateService.js';
import { PluginRuntime } from './plugin-runtime.js';
import { permitOf, revocationWaitMs, type PermitRead } from './plugin-permit.js';
import { rangesFor, usersInRanges, type RangeContext } from './plugin-scope.js';
import { deletePluginKeys } from './plugin-data.js';
import { PluginNotRun, type PluginReply, type PluginRunner } from './plugin-runner.js';
import { sendPluginHttp, type PluginHttpRequest } from './plugin-http.js';
import { EventList, eventListKey, pauseMs, readEvent, writeEvent, type PluginEvent } from './plugin-events.js';
import { CORE_EVENTS, onCoreEvent, type CoreEventName, type CoreEvents } from './core-events.js';
import type { OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

type Invocation = {
	manifest: PluginManifest;
	status: PluginStatus;
	caller: MiLocalUser | null;
	/** User ids the request itself names (validated `misskey:id` params, or the users of a core event) */
	subjects: ReadonlySet<string>;
	/** Set while a core event is handled: a message can then be addressed only to a user the event names */
	event: CoreEventName | null;
	/** True only inside an endpoint that requires a moderator */
	asModerator: boolean;
};

/** The permit of the status that was read with a request or an event */
const permitFrom = (status: PluginStatus) => permitOf(status.revocations, status.readAt);

type Plugin = {
	manifest: PluginManifest;
	/** Null for a plugin without a component: nothing of it runs on the server */
	runtime: PluginRunner<Invocation> | null;
};

const positiveNumber = (value: string | undefined, fallback: number) => Number(value) > 0 ? Number(value) : fallback;

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms).unref());

/** What is stored of who used a plugin: a server of before stored a bare number that is not this one */
const reachMark = (revocations: number) => `r${revocations}`;

/** Something about this server that keeps a part of a plugin from working. More kinds may be added */
type Problem =
	| { kind: 'clientCodeNotAllowed' }
	/**
	 * An earlier plugin has this page path, so this one is not listed with it. Where the page has alternatives:
	 * `as` is the path it would be opened at now, `free` the choices that no plugin holds
	 */
	| { kind: 'pagePathTaken'; path: string; by: string; as?: string; free?: string[] };

type Bound = { tag: 'unbounded' } | { tag: 'inclusive' | 'exclusive'; val: number };

const redisBound = (bound: Bound, side: 'min' | 'max'): string | number =>
	bound.tag === 'unbounded' ? (side === 'min' ? '-inf' : '+inf') : bound.tag === 'exclusive' ? `(${bound.val}` : bound.val;

class PluginEndpoint extends Endpoint<any, any> {}

const unavailableFallback = {
	message: 'This feature is not available on this server.',
	code: 'PLUGIN_UNAVAILABLE',
	id: '0f6c5f0e-4a53-4b64-9d0e-6c1a9a3f2b71',
};

/** Every instance is at work. Answered before any error a plugin declared for not being available */
const busy = {
	message: 'This feature is busy. Please try again.',
	code: 'PLUGIN_BUSY',
	id: '6a1f0b3c-2d8e-4c97-b5a4-9e0f7c13d8a2',
	kind: 'server' as const,
	httpStatusCode: 503,
};

type EndpointErrors = Record<string, { code: string; id: string; message: string }>;

/** As core answers a param that does not fit */
const tooLarge = (reason: string) => new ApiError({
	message: 'Invalid param.',
	code: 'INVALID_PARAM',
	id: '3d81ceae-475f-4600-b2a8-2bc116157532',
}, { reason });

/** A JSON text a component passes to a host function: measured, then parsed */
const messageFrom = (text: unknown, as: 'message' | 'directMessage' = 'message'): unknown => {
	const admitted = admitOutput(as, text);
	if (!admitted.ok) throw new HoniPlugError(`refused: ${admitted.problem}`);
	return admitted.value;
};

/** The declared error to answer with when an endpoint may not run */
const unavailable = (declared: PluginEndpointDeclaration, errors: EndpointErrors) => new ApiError(
	declared.unavailableError != null && Object.hasOwn(errors, declared.unavailableError) ? errors[declared.unavailableError] : unavailableFallback);

const cleanForLog = (value: unknown): unknown => typeof value === 'string' ? oneLine(value)
	: Array.isArray(value) ? value.map(cleanForLog)
	: isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [oneLine(key, 128), cleanForLog(item)]))
	: value;

/** What of a plugin runs now: everything, only what it declares for the time it is turned off, or nothing */
type Runs = 'all' | 'cleanup' | 'nothing';

/** How the running of a plugin stands, as the process that answers sees it. More states may be added */
type RuntimeState = {
	state: 'off' | 'running' | 'starting' | 'retrying' | 'unavailable' | 'halted' | (string & {});
	since: string | null;
	reason: string | null;
};

const notRunning: RuntimeState = { state: 'off', since: null, reason: null };

function runtimeStateOf(status: PluginStatus, runs: Runs, hasComponent: boolean): RuntimeState {
	const wrong = (state: RuntimeState['state'], reason: string): RuntimeState => ({ state, since: status.since?.toISOString() ?? null, reason });
	if (status.halted != null) return wrong('halted', status.halted.reason);
	if (!hasComponent || !status.approved) return notRunning;
	if (status.failure != null) return wrong('unavailable', status.failure);
	if (runs === 'nothing') return notRunning;
	if (status.trouble != null) return wrong('retrying', status.trouble);
	return { state: status.preparing ? 'starting' : 'running', since: null, reason: null };
}

function subjectsOf(schema: Record<string, unknown>, params: Record<string, unknown>): Set<string> {
	const properties = (schema.properties ?? {}) as Record<string, { format?: string }>;
	return new Set(Object.entries(properties)
		.filter(([name, field]) => field.format === 'misskey:id' && typeof params[name] === 'string')
		.map(([name]) => params[name] as string));
}

@Injectable()
export class HoniPlugService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
	private logger: Logger;
	private plugins = new Map<string, Plugin>();
	private timers: NodeJS.Timeout[] = [];
	private unsubscribes: (() => void)[] = [];
	private revocationChecks: NodeJS.Timeout | undefined;
	private eventLists = new Map<Plugin, EventList>();
	/** The most revocations of each plugin that this process has read or been told of */
	private seenRevocations = new Map<string, number>();
	private eventChecks: NodeJS.Timeout | undefined;
	/** This process runs plugins: it takes the events that others have written */
	private takesEvents = false;
	/** This process runs no plugin: its core events are written for the processes that do */
	private forwarding = false;
	private closed = false;
	private logBudget = new LogBudget();
	/** What the database and Valkey are seen to do: a failure that is theirs is not counted against a plugin */
	private health: ServerHealth;
	/** The plugins that this process has halted and that it has not yet seen being tried again */
	private haltedHere = new Set<string>();
	/** Tells its own words apart from those of the other processes */
	private readonly processMark = randomUUID();

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.meta)
		private meta: MiMeta,

		@Inject(DI.usersRepository)
		private usersRepository: UsersRepository,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		private pluginStateService: PluginStateService,
		private httpRequestService: HttpRequestService,
		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private userEntityService: UserEntityService,
		private roleService: RoleService,
		private moderationLogService: ModerationLogService,
		private loggerService: LoggerService,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		private notificationService: NotificationService,
	) {
		this.logger = this.loggerService.getLogger('plugin');
		this.health = new ServerHealth([() => this.pluginStateService.probe(), async () => this.redisClient.ping()]);
	}

	@bindThis
	public async onModuleInit(): Promise<void> {
		const root = pluginsDir();
		// Only the host writes here. It must not be writable by whoever puts files into the plugins directory
		const cacheRoot = pluginCacheRoot(root);
		const limits = {
			prepareTimeoutMs: positiveNumber(process.env.HONIPLUG_PREPARE_TIMEOUT_MS, 60_000),
			initTimeoutMs: positiveNumber(process.env.HONIPLUG_INIT_TIMEOUT_MS, 10_000),
			memoryBytes: positiveNumber(process.env.HONIPLUG_MAX_MEMORY_MB, 256) * 1024 * 1024,
		};
		const found = reloadInstalledPlugins();
		if (found.length > 0) prepareValidators();
		for (const installed of found) {
			if (installed.manifest == null) {
				this.logger.error(`Plugin "${installed.id}" is disabled: ${installed.error}`);
				continue;
			}
			const manifest = installed.manifest;
			// Without a component there is nothing to run: no instance
			if (manifest.component == null) {
				this.plugins.set(manifest.id, { manifest, runtime: null });
				continue;
			}
			// The one place that chooses what runs components (plugin-runner.ts)
			const runtime = new PluginRuntime<Invocation>(
				{ componentPath: `${installed.dir}/${manifest.component}`, componentSha256: componentHash(manifest), cacheRoot, pluginsDir: root },
				limits,
				async () => this.notingFailure(() => this.systemInvocation(manifest)),
				this.hostCall,
				(_, level, message, attributes) => this.writeLog(manifest.id, level, message, attributes),
				(reason, halted) => {
					this.pluginStateService.setFailure(manifest.id, reason);
					if (reason == null) return;
					this.pluginLog(manifest.id, 'error', `Plugin "${manifest.id}" is unavailable: ${reason}`);
					if (halted !== undefined) void this.halt(manifest, `${halted}: ${reason}`);
				},
				preparing => this.pluginStateService.setPreparing(manifest.id, preparing),
				(method, error) => {
					if (isServerSide(error)) this.health.note();
					this.pluginLog(manifest.id, 'warn', `Plugin "${manifest.id}": ${method} failed: ${error instanceof Error ? error.message : String(error)}`);
				},
				this.permitReader(manifest),
				{
					serverTrouble: () => this.health.troubled(),
					onTrouble: reason => {
						this.pluginStateService.setTrouble(manifest.id, reason);
						if (reason != null) this.pluginLog(manifest.id, 'warn', `Plugin "${manifest.id}" did not start and is tried again: ${reason}`);
					},
				});
			this.plugins.set(manifest.id, { manifest, runtime });
		}
		// The numbers of revocations before any event can happen: see `approvalAt`. One that cannot be read is not
		// waited for again
		await Promise.all([...this.plugins.values()].filter(plugin => plugin.runtime != null && plugin.manifest.subscribes?.length).map(async plugin => {
			try {
				this.saw(plugin.manifest.id, await this.pluginStateService.revocations(plugin.manifest.id));
			} catch (err) {
				this.logger.warn(`The revocations of plugin "${plugin.manifest.id}" could not be read: ${err instanceof Error ? err.message : String(err)}`);
			}
		}));
		for (const name of ['userSuspended', 'userDeleted'] as const) {
			this.unsubscribes.push(onCoreEvent(name, payload => this.notify(name, payload)));
		}
	}

	// NOTE: apart from `onModuleInit` on purpose, which only what runs plugins may change
	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		this.unsubscribes.push(onCoreEvent('blockingDeleted', payload => this.notify('blockingDeleted', payload)));
		this.watchRevocations();
		// A test server starts no daemons: a test of what the timers do asks for them
		if (process.env.NODE_ENV === 'test' && process.env.HONIPLUG_TEST_TIMERS === '1') this.startTimers();
		// Before the server answers anything
		await Promise.all(installedPlugins().map(async ({ manifest }) => {
			if (manifest?.config != null && secretFields(manifest.config as ValueSchema).length > 0) await this.forgetSecretValues(manifest);
		}));
	}

	/** Takes out of the database what was typed where the manifest has a secret field (an earlier version may not have) */
	private async forgetSecretValues(manifest: PluginManifest): Promise<void> {
		try {
			const { adminConfig } = await this.pluginStateService.status(manifest);
			const kept = withoutSecretValues(manifest, adminConfig);
			if (canonicalJson(kept) === canonicalJson(adminConfig)) return;
			const written = await this.pluginStateService.update(manifest.id, { config: kept, configDigest: configDigestOf(adminConfig) });
			if (written.ok) this.logger.warn(`Plugin "${manifest.id}": a value stored where a secret is read from the environment was removed. An admin has to name the variable in its settings`);
		} catch (err) {
			// The list and the plugin still never get the value
			this.logger.error(`Plugin "${manifest.id}": stored values of secret settings could not be removed: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/**
	 * For a process that only works on jobs, before it takes its first one: it runs no plugin, and writes its core
	 * events into lists in Valkey for the processes that do
	 */
	@bindThis
	public forwardOnly(): void {
		this.forwarding = true;
		clearInterval(this.revocationChecks);
	}

	/**
	 * Ends what a revocation in another process leaves running: told of it, and looked for in the database in case
	 * the word was lost. Nothing of it starts anyway, as the permits end by themselves (plugin-permit.ts)
	 */
	private watchRevocations(): void {
		const onMessage = (_: string, data: string): void => {
			const obj = JSON.parse(data) as { channel?: string; message?: { type?: string; body?: { name: string; revocations: number; from: string } } };
			if (obj.channel !== 'internal') return;
			if (obj.message?.type === 'pluginChanged') {
				const { name, revocations } = obj.message.body!;
				this.saw(name, revocations);
				this.plugins.get(name)?.runtime?.stop(revocations);
			} else if (obj.message?.type === 'pluginHalted') {
				this.plugins.get(obj.message.body!.name)?.runtime?.stop();
			} else if (obj.message?.type === 'pluginRetried') {
				const { name, from } = obj.message.body!;
				if (from !== this.processMark) void this.followChange(name);
			} else if (obj.message?.type === 'pluginEventsForwarded' && this.takesEvents) {
				const plugin = this.plugins.get(obj.message.body!.name);
				if (plugin !== undefined) this.eventsOf(plugin).look();
			}
		};
		this.redisForSub.on('message', onMessage);
		this.unsubscribes.push(() => this.redisForSub.off('message', onMessage));
		/** A reading that has not come back is not asked for again */
		const reading = new Set<Plugin>();
		this.revocationChecks = setInterval(() => {
			for (const plugin of this.plugins.values()) {
				if (plugin.runtime == null || reading.has(plugin)) continue;
				reading.add(plugin);
				void this.pluginStateService.revocations(plugin.manifest.id)
					.then(revocations => {
						this.saw(plugin.manifest.id, revocations);
						plugin.runtime!.stop(revocations);
					})
					.catch((err: unknown) => this.logger.warn(`The revocations of plugin "${plugin.manifest.id}" could not be read: ${err instanceof Error ? err.message : String(err)}`))
					.finally(() => reading.delete(plugin));
			}
			for (const id of this.haltedHere) void this.lookAtHalt(id);
		}, BUDGET.revocationCheckMs);
		this.revocationChecks.unref();
	}

	private permitReader(manifest: PluginManifest): PermitRead {
		return async () => {
			const status = await this.notingFailure(() => this.pluginStateService.status(manifest));
			// Also where the word of a halt was lost: nothing of a halted plugin is started
			return status.approved && status.halted == null ? permitFrom(status) : null;
		};
	}

	/** A read of the server's own that fails says that a server behind it is in trouble */
	private async notingFailure<TRead>(read: () => Promise<TRead>): Promise<TRead> {
		try {
			return await read();
		} catch (err) {
			this.health.note();
			throw err;
		}
	}

	/** Halts a plugin that keeps failing: at once here, for every process as soon as it can be stored */
	private async halt(manifest: PluginManifest, reason: string): Promise<void> {
		this.pluginStateService.holdHalt(manifest, haltReason(reason));
		this.haltedHere.add(manifest.id);
		await this.storeHalt(manifest.id, haltReason(reason));
	}

	/** The one process that stores it tells the others, and the administrators */
	private async storeHalt(pluginId: string, reason: string): Promise<void> {
		try {
			if (!await this.pluginStateService.storeHalt(pluginId)) return;
		} catch (err) {
			this.pluginLog(pluginId, 'warn', `Plugin "${pluginId}": its halt could not be stored yet: ${err instanceof Error ? err.message : String(err)}`);
			return;
		}
		this.logger.error(`Plugin "${pluginId}" is halted: ${reason}`);
		this.globalEventService.publishInternalEvent('pluginHalted', { name: pluginId });
		try {
			await this.tellAdministrators(pluginId, reason);
		} catch (err) {
			this.logger.warn(`The administrators could not be told that plugin "${pluginId}" is halted: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private async tellAdministrators(pluginId: string, reason: string): Promise<void> {
		// Once in a while for one plugin, however often and by whichever process it is halted
		if (await this.redisClient.set(`plugin:${pluginId}:halt-notified`, '1', 'PX', BUDGET.halt.noticeEveryMs, 'NX') == null) return;
		const administrators = new Set(await this.roleService.getAdministratorIds());
		if (this.meta.rootUserId != null) administrators.add(this.meta.rootUserId);
		for (const userId of administrators) {
			const { lang } = await this.cacheService.userProfileCache.fetch(userId);
			const { header, body } = await haltNotice(this.config.rootDir, lang, pluginId, reason);
			this.notificationService.createNotification(userId, 'app', { appAccessTokenId: null, customHeader: header, customBody: body, customIcon: null });
		}
	}

	/** Stores a halt that still waits, or forgets one that is no longer there although no word of it came */
	private async lookAtHalt(pluginId: string): Promise<void> {
		const plugin = this.plugins.get(pluginId);
		if (plugin === undefined) return;
		try {
			const { halted } = await this.pluginStateService.status(plugin.manifest);
			if (halted == null) this.tryAgain(pluginId);
			else if (this.pluginStateService.haltWaits(pluginId)) await this.storeHalt(pluginId, halted.reason);
		} catch (err) {
			this.pluginLog(pluginId, 'warn', `Plugin "${pluginId}": its halt could not be looked at: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	/** Forgets what this process gave up of a plugin, so that the next call tries it */
	private tryAgain(pluginId: string): void {
		this.haltedHere.delete(pluginId);
		this.pluginStateService.dropHeldHalt(pluginId);
		this.plugins.get(pluginId)?.runtime?.reset();
	}

	/** After another process changed a plugin: this one does as that one did */
	private async followChange(pluginId: string): Promise<void> {
		const plugin = this.plugins.get(pluginId);
		if (plugin === undefined) return;
		this.tryAgain(pluginId);
		// One that runs no plugin starts none
		if (!this.takesEvents) return;
		try {
			await this.startIfActive(plugin);
		} catch (err) {
			this.pluginLog(pluginId, 'warn', `Plugin "${pluginId}": it could not be started after a change: ${err instanceof Error ? err.message : String(err)}`);
		}
	}

	private async startIfActive(plugin: Plugin): Promise<void> {
		const status = await this.pluginStateService.status(plugin.manifest);
		// Not awaited: the reason of a failure is shown in the list
		if (status.active) void this.start(plugin, status.revocations).catch(() => {});
	}

	@bindThis
	public async onApplicationShutdown(): Promise<void> {
		for (const timer of this.timers) clearInterval(timer);
		this.closed = true;
		clearInterval(this.revocationChecks);
		clearInterval(this.eventChecks);
		for (const unsubscribe of this.unsubscribes) unsubscribe();
		for (const list of this.eventLists.values()) list.close();
		await Promise.all([...this.plugins.values()].map(plugin => plugin.runtime?.close()));
		this.plugins.clear();
	}

	/**
	 * Starts the approved plugins now instead of at the first call. The server does not wait for this: a
	 * plugin that cannot start is marked unusable and nothing else is affected.
	 */
	@bindThis
	public async warmUp(): Promise<void> {
		// Also what was written while no such process ran
		this.takesEvents = true;
		const takeEvents = () => {
			for (const plugin of this.plugins.values()) {
				if (plugin.runtime != null && plugin.manifest.subscribes?.length) this.eventsOf(plugin).look();
			}
		};
		takeEvents();
		this.eventChecks = setInterval(takeEvents, BUDGET.events.takeEveryMs);
		this.eventChecks.unref();
		for (const plugin of this.plugins.values()) {
			const { id } = plugin.manifest;
			try {
				const { status } = await this.systemInvocation(plugin.manifest);
				if (status.halted != null) {
					this.logger.warn(`Plugin "${id}" is not run as it is halted: ${status.halted.reason}`);
					continue;
				}
				if (!status.approved) {
					this.logger.info(`Plugin "${id}" is not run: ${status.approval === 'changed' ? `what was approved changed (${status.changed.join(', ')}), an admin has to approve it again` : 'an admin has not turned it on'}`);
					continue;
				}
				// Turned off with no clean-up declared: not even `init` runs
				const afterTurnOff = afterTurnOffOf(plugin.manifest);
				if (!status.enabled && afterTurnOff.endpoints.length + afterTurnOff.timers.length + afterTurnOff.events.length === 0) continue;
				// A plugin with a bad or incomplete config stays off; Misskey keeps running
				if (!status.config.ok) this.logger.error(`Plugin "${id}" is unavailable: ${status.config.error}`);
				else if (status.config.missing.length > 0) this.logger.warn(`Plugin "${id}" is not configured yet: ${status.config.missing.join(', ')}`);
				await this.start(plugin, status.revocations);
			} catch (err) {
				// The message can quote the plugin
				this.pluginLog(id, 'error', `Plugin "${id}" cannot be started: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
	}

	private async start(plugin: Plugin, revocations: number): Promise<void> {
		if (plugin.runtime == null) return;
		const started = performance.now();
		await plugin.runtime.start(revocations);
		this.logger.info(`Plugin "${plugin.manifest.id}" ${plugin.manifest.version} started in ${Math.round(performance.now() - started)}ms`);
	}

	/**
	 * After an admin changed something: tries a failed or halted plugin again, and starts one that may now run.
	 * `turnedOff`: the change that was just written turned the switch off
	 */
	@bindThis
	public async applyChanges(pluginId: string, turnedOff = false): Promise<void> {
		// Also of one that no longer loads: a screen of it can still be open
		if (turnedOff) this.tellScreensOff(pluginId);
		const plugin = this.plugins.get(pluginId);
		if (plugin == null) return;
		await this.pluginStateService.clearHalt(pluginId);
		this.tryAgain(pluginId);
		this.globalEventService.publishInternalEvent('pluginRetried', { name: pluginId, from: this.processMark });
		await this.startIfActive(plugin);
	}

	/**
	 * Tells every screen that is open that the plugin was turned off or revoked, so that it stops there too.
	 * Only the process that wrote it calls this, after the write (for a revocation before `revoke`, which waits),
	 * and only when the write turned the switch off
	 */
	@bindThis
	public tellScreensOff(pluginId: string): void {
		this.globalEventService.publishBroadcastStream('pluginDisabled', { id: pluginId });
	}

	/**
	 * After the approval was revoked (`revocations` of the database now): ends the instances and whatever the
	 * revocation should not leave behind. Resolves when nothing of the plugin can start any more
	 */
	@bindThis
	public async revoke(pluginId: string, revocations: number): Promise<void> {
		// Before anything that waits for another server
		this.plugins.get(pluginId)?.runtime?.stop(revocations);
		this.globalEventService.publishInternalEvent('pluginChanged', { name: pluginId, revocations });
		// Every permit that was read before the database had the revocation ends within this. Nothing of Valkey is
		// waited for, which may be down: who used the plugin is stored with the number of revocations of then, so
		// the plugin does not reach them after a new approval
		await new Promise<void>(resolve => setTimeout(resolve, revocationWaitMs()));
	}

	/** Runs the manifests' timers. Called under the same conditions as the core daemons. */
	@bindThis
	public startTimers(): void {
		for (const plugin of this.plugins.values()) {
			for (const [name, { intervalSec }] of Object.entries(plugin.manifest.timers ?? {})) {
				const timer = setInterval(() => {
					void this.runTimer(plugin.manifest.id, name).catch(err => this.pluginLog(plugin.manifest.id, 'error', `Timer "${name}" of plugin "${plugin.manifest.id}" failed: ${err instanceof Error ? err.message : String(err)}`));
				}, intervalSec * 1000);
				timer.unref();
				this.timers.push(timer);
			}
		}
	}

	@bindThis
	public async runTimer(pluginId: string, name: string): Promise<void> {
		const plugin = this.plugins.get(pluginId);
		if (plugin?.runtime == null) return;
		const intervalMs = (plugin.manifest.timers?.[name]?.intervalSec ?? 1) * 1000;
		// What this server's side keeps from starting is tried again within this round only: the next one is another
		const until = performance.now() + intervalMs - 500;
		let locked = false;
		for (let round = 1; ; round++) {
			let calling = false;
			try {
				const invocation = await this.systemInvocation(plugin.manifest);
				const { approved, configured, failure } = invocation.status;
				if (!approved || !configured || failure != null) return;
				// One process per interval, however many processes run timers
				if (!locked && await this.redisClient.set(`plugin:${pluginId}:timer:${name}`, '1', 'PX', Math.max(intervalMs - 500, 500), 'NX') == null) return;
				locked = true;
				calling = true;
				this.expectOk(pluginId, `timer ${name}`, await plugin.runtime.call('onTimer', [name], invocation, { kind: 'timer', permit: permitFrom(invocation.status), until }));
				return;
			} catch (err) {
				const notStarted = !calling || (err instanceof PluginNotRun && err.why === 'host');
				if (!notStarted || this.closed || performance.now() + pauseMs(round) >= until) throw err;
			}
			await sleep(pauseMs(round));
		}
	}

	/** Puts the event on the list of every subscribed plugin. Waits for nothing: core goes on at once */
	private notify<TName extends CoreEventName>(name: TName, payload: CoreEvents[TName]): void {
		const at = Date.now();
		for (const plugin of this.plugins.values()) {
			if (plugin.runtime == null || !plugin.manifest.subscribes?.includes(name)) continue;
			this.eventsOf(plugin).add({ name, payload, at, revocations: this.approvalAt(plugin.manifest, at) });
		}
	}

	/** Read when the event happens, however long it then waits: see `PluginEvent.revocations` */
	private async approvalAt(manifest: PluginManifest, at: number): Promise<number | null> {
		// From before the event: it stands for the number when the database cannot be read now. A later reading
		// could be of an approval that was given after a revocation which came after the event
		const seen = this.seenRevocations.get(manifest.id);
		for (let round = 1; !this.closed && Date.now() - at <= BUDGET.events.maxAgeMs; round++) {
			try {
				const { status } = await this.systemInvocation(manifest);
				return status.approved ? status.revocations : null;
			} catch {
				if (seen !== undefined) return seen;
				await sleep(pauseMs(round));
			}
		}
		return null;
	}

	private saw(pluginId: string, revocations: number): void {
		this.seenRevocations.set(pluginId, Math.max(revocations, this.seenRevocations.get(pluginId) ?? 0));
	}

	private eventsOf(plugin: Plugin): EventList {
		let list = this.eventLists.get(plugin);
		if (list === undefined) {
			const { id } = plugin.manifest;
			list = new EventList(
				event => this.forwarding ? this.forwardEvent(plugin, event) : this.giveEvent(plugin, event),
				() => this.takeEvent(plugin),
				why => this.pluginLog(id, 'warn', `Plugin "${id}": ${why}`));
			this.eventLists.set(plugin, list);
		}
		return list;
	}

	/** Always true: an event that may have been written is not written again */
	private async forwardEvent(plugin: Plugin, event: PluginEvent): Promise<boolean> {
		const { id } = plugin.manifest;
		const revocations = await event.revocations;
		if (revocations === null) return true;
		const most = BUDGET.events.forwarded;
		try {
			const [[error, length] = []] = await this.redisClient.multi()
				.rpush(eventListKey(id), writeEvent(event, revocations))
				.ltrim(eventListKey(id), -most, -1)
				.pexpire(eventListKey(id), BUDGET.events.maxAgeMs)
				.exec() ?? [];
			if (error != null) throw error;
			if (Number(length) > most) this.pluginLog(id, 'warn', `Plugin "${id}": more than ${most} events wait: the oldest was thrown away`);
			this.globalEventService.publishInternalEvent('pluginEventsForwarded', { name: id });
		} catch (err) {
			this.pluginLog(id, 'error', `Plugin "${id}": ${event.name} may not have been written and is not written again: ${err instanceof Error ? err.message : String(err)}`);
		}
		return true;
	}

	/** One event is taken by one process only */
	private async takeEvent(plugin: Plugin): Promise<PluginEvent | null> {
		if (!this.takesEvents) return null;
		const { id } = plugin.manifest;
		try {
			for (let text; (text = await this.redisClient.lpop(eventListKey(id))) != null;) {
				const event = readEvent(text);
				if (event !== null) return event;
				this.pluginLog(id, 'warn', `Plugin "${id}": an event that could not be read was thrown away`);
			}
		} catch (err) {
			this.pluginLog(id, 'warn', `Plugin "${id}": the events that wait could not be taken: ${err instanceof Error ? err.message : String(err)}`);
		}
		return null;
	}

	/** False when this server's side kept it from starting */
	private async giveEvent(plugin: Plugin, { name, payload, at, revocations }: PluginEvent): Promise<boolean> {
		const { id } = plugin.manifest;
		const approvedAt = await revocations;
		if (approvedAt === null || plugin.runtime == null || !plugin.manifest.subscribes?.includes(name)) return true;
		/** The users the event is about */
		const named = 'userId' in payload ? [payload.userId] : [payload.blockerId, payload.blockeeId];
		let invocation: Invocation;
		try {
			invocation = { ...await this.systemInvocation(plugin.manifest), subjects: new Set(named), event: name };
		} catch {
			return false;
		}
		const { approved, configured, failure, usable } = invocation.status;
		if (invocation.status.revocations !== approvedAt) {
			this.pluginLog(id, 'info', `Plugin "${id}": ${name} was thrown away: the approval was revoked after it happened`);
			return true;
		}
		// What cleans up waits for a halted plugin until it is tried again or too old. The rest is thrown away
		if (invocation.status.halted != null && CORE_EVENTS[name].whileOff && approved && configured) return false;
		// Only an event for cleaning up reaches a plugin that is turned off
		if (CORE_EVENTS[name].whileOff ? !approved || !configured || failure != null : !usable) return true;
		try {
			const problem = inputProblem(payload, BUDGET.coreEvent);
			if (problem != null) throw new HoniPlugError(problem);
			const until = performance.now() + at + BUDGET.events.maxAgeMs - Date.now();
			this.expectOk(id, `event ${name}`, await plugin.runtime.call('onEvent', [name, JSON.stringify(payload)], invocation, { kind: 'event', permit: permitFrom(invocation.status), until }));
		} catch (err) {
			if (err instanceof PluginNotRun && err.why === 'host') return false;
			// Halted while this one waited for it: kept, as above
			if (err instanceof PluginNotRun && CORE_EVENTS[name].whileOff && (await this.pluginStateService.status(plugin.manifest).catch(() => null))?.halted != null) return false;
			this.pluginLog(id, 'error', `Plugin "${id}" failed to handle ${name}: ${err instanceof Error ? err.message : String(err)}`);
		}
		return true;
	}

	private async systemInvocation(manifest: PluginManifest): Promise<Invocation> {
		const status = await this.pluginStateService.status(manifest);
		this.saw(manifest.id, status.revocations);
		return { manifest, status, caller: null, subjects: new Set(), event: null, asModerator: false };
	}

	private expectOk(pluginId: string, what: string, reply: PluginReply): void {
		if (reply.ok) return;
		const admitted = admitOutput('arguments', reply.error);
		this.pluginLog(pluginId, 'error', `Plugin "${pluginId}" failed (${what}): ${admitted.ok ? JSON.stringify(admitted.value) : admitted.problem}`);
	}

	/** Everything a plugin can make the server log goes through here: capped per plugin, one line each */
	private pluginLog(pluginId: string, level: 'debug' | 'info' | 'warn' | 'error', message: string, attributes?: Record<string, unknown>): void {
		const { allowed, droppedBefore } = this.logBudget.take(pluginId);
		if (droppedBefore > 0) this.logger.warn(`Plugin "${pluginId}": ${droppedBefore} lines were not logged in the minute before`);
		if (!allowed) return;
		this.logger.write({ level, message: oneLine(message), ...(attributes === undefined ? {} : { attributes: attributes as never }) });
	}

	private writeLog(pluginId: string, level: string, message: string, attributes: string | undefined): void {
		let parsed: unknown;
		if (attributes !== undefined) {
			const admitted = admitOutput('message', attributes);
			parsed = admitted.ok ? admitted.value : { raw: attributes };
		}
		// Keys and strings of the plugin's choosing are printed with the line, so they are cleaned like the message
		const cleaned = isObject(parsed) ? cleanForLog(parsed) as Record<string, unknown> : {};
		this.pluginLog(pluginId, level as 'debug' | 'info' | 'warn' | 'error', `[${pluginId}] ${message}`, { ...cleaned, 'plugin.id': pluginId });
	}

	//#region API endpoints

	/**
	 * `reserved` is the first path segment of each core endpoint (and of each admin one): a plugin with
	 * such an id is not loaded. The API server passes it, as this service cannot import the endpoint list.
	 */
	@bindThis
	public endpoints(reserved: Iterable<string>): (IEndpoint & { exec: Endpoint<any, any>['exec'] })[] {
		for (const installed of reserveIds(reserved)) {
			if (installed.manifest == null && this.plugins.delete(installed.id)) this.logger.error(`Plugin "${installed.id}" is disabled: ${installed.error}`);
		}
		return [...this.plugins.values()].flatMap(plugin => Object.entries(plugin.manifest.endpoints ?? {}).map(([name, declared]) => {
			const meta = this.endpointMeta(plugin.manifest.id, declared);
			// Only checks the params, and gives back what it checked: what answers is `handleRequest` below
			const endpoint = new PluginEndpoint(meta, structuredClone(declared.params) as never, (async (params: Record<string, unknown>) => params) as never, () => {
				const built = validatorsOf(plugin.manifest);
				if (!built.ok) throw new Error(built.error);
				return built.validators.params.get(name)!;
			});
			// The params are not even validated before an admin approved the plugin
			const exec: Endpoint<any, any>['exec'] = async (...args) => {
				// Core keeps the request's body for its error log: the login token does not stay in it
				if (isObject(args[0])) delete args[0].i;
				// Read once for the whole request: a permit of it still ends in time after a revocation (plugin-permit.ts)
				const status = await this.pluginStateService.status(plugin.manifest);
				if (!status.approved) throw unavailable(declared, meta.errors);
				// Before the validator reads the body: a visitor chooses its size, the plugin what checking it costs
				const problem = inputProblem(args[0]);
				if (problem != null) throw tooLarge(problem);
				return this.handleRequest(plugin, name, declared, meta, status, await endpoint.exec(...args), args[1]);
			};
			return { name, meta, params: declared.params as never, exec } as never;
		}));
	}

	private endpointMeta(pluginId: string, declared: PluginEndpointDeclaration) {
		return {
			tags: [`plugin:${pluginId}`],
			requireCredential: declared.requireCredential ?? false,
			requireModerator: declared.requireModerator ?? false,
			requireAdmin: declared.requireAdmin ?? false,
			...(declared.permission ? { kind: `${declared.permission}:plugin:${pluginId}` } : {}),
			...(declared.limit ? { limit: { duration: declared.limit.durationMs, max: declared.limit.max } } : {}),
			errors: Object.fromEntries(Object.entries(declared.errors ?? {}).map(([code, error]) => [code, { code, id: error.id, message: error.message }])) as EndpointErrors,
		};
	}

	private async handleRequest(plugin: Plugin, name: string, declared: PluginEndpointDeclaration, meta: ReturnType<HoniPlugService['endpointMeta']>, status: PluginStatus, body: Record<string, unknown>, me: MiLocalUser | null): Promise<unknown> {
		const pluginId = plugin.manifest.id;
		const declaredError = (code: string) => Object.hasOwn(meta.errors, code) ? meta.errors[code] : null;
		// NOTE: `body` is the request's body: it holds the login token (`i`) and whatever else a client sent
		const params = pickDeclared(declared.params as ValueSchema, body) as Record<string, unknown>;
		const mode = declared.whenDisabled ?? 'reject';
		// `whenDisabled` is about a plugin that an admin turned on once: before that, nothing of it runs
		if (!status.approved || status.failure != null || (mode === 'reject' && !status.usable) || (mode === 'run-if-configured' && !status.configured)) {
			throw unavailable(declared, meta.errors);
		}

		if (me != null && declared.reachableForSec != null) {
			await this.redisClient.set(this.reachableKey(pluginId, me.id), reachMark(status.revocations), 'EX', declared.reachableForSec);
		}

		let reply: PluginReply;
		const asModerator = (declared.requireModerator ?? false) || (declared.requireAdmin ?? false);
		try {
			// NOTE: only a plugin with a component has endpoints (the registry refuses others)
			reply = await plugin.runtime!.call('handleRequest', [name, me?.id, JSON.stringify(params)], {
				manifest: plugin.manifest,
				status,
				caller: me,
				subjects: subjectsOf(declared.params, params),
				event: null,
				asModerator,
			}, { kind: asModerator ? 'moderator' : 'user', permit: permitFrom(status) });
		} catch (err) {
			// `PluginNotRun`: the code did not start. Anything else is a fault of the runner, and whether it started is
			// not known. Every reason but `busy`, and a fault, is answered alike
			const what = err instanceof PluginNotRun ? 'cannot run' : 'was not answered by its runner';
			this.pluginLog(pluginId, 'error', `Plugin "${pluginId}" ${what}: ${err instanceof Error ? err.message : String(err)}`);
			throw err instanceof PluginNotRun && err.why === 'busy' ? new ApiError(busy) : unavailable(declared, meta.errors);
		}
		if (reply.ok) {
			const admitted = admitOutput('result', reply.value);
			if (admitted.ok) return admitted.value ?? undefined;
			this.pluginLog(pluginId, 'error', `Plugin "${pluginId}" answered ${name} with what is refused: ${admitted.problem}`);
			throw unavailable(declared, meta.errors);
		}
		const failure = reply.error as { tag?: string; val?: string };
		if (failure?.tag === 'declared') {
			const error = declaredError(failure.val ?? '');
			if (error != null) throw new ApiError(error);
		}
		// The detail stays in the log: it can hold what the plugin knows about others, and paths of the server
		this.expectOk(pluginId, name, reply);
		throw new Error(`Plugin "${pluginId}" failed`);
	}

	//#endregion

	//#region Stream channels

	/** `<plugin id>:<channel>` */
	@bindThis
	public channel(name: string): { pluginId: string; requireCredential: boolean; events: Record<string, { filter: 'none' | 'subject' }> } | null {
		const separator = name.indexOf(':');
		const plugin = this.plugins.get(name.slice(0, separator));
		const local = name.slice(separator + 1);
		if (separator < 0 || plugin == null || !Object.hasOwn(plugin.manifest.channels ?? {}, local)) return null;
		const declared = plugin.manifest.channels![local];
		return { pluginId: plugin.manifest.id, requireCredential: declared.requireCredential ?? false, events: declared.events };
	}

	@bindThis
	public async isUsable(pluginId: string): Promise<boolean> {
		const plugin = this.plugins.get(pluginId);
		return plugin != null && (await this.pluginStateService.status(plugin.manifest)).usable;
	}

	//#endregion

	//#region Admin

	@bindThis
	public async list() {
		// Each state is read once: what `problems` says of the pages and the other fields are of the same read
		const statuses = new Map<PluginManifest, PluginStatus>();
		await Promise.all(installedPlugins().map(async ({ manifest }) => {
			if (manifest != null) statuses.set(manifest, await this.pluginStateService.status(manifest));
		}));
		const statusOf = (manifest: PluginManifest) => statuses.get(manifest)!;
		const taken = new Map((await this.pluginStateService.listedScreens(statusOf)).map(screen => [screen.manifest.id, screen.taken]));
		/** Of the plugins that can be put in order; every entry of the list carries it */
		const orderDigest = orderDigestOf([...statuses].filter(([manifest, status]) => status.approved && isOrdered(manifest)).map(([manifest, status]) => ({ manifest, stored: status.storedPlacement })));
		/** A plugin of which only a name and what is wrong can be said */
		const notLoaded = (name: string, installed: boolean, error: string) => ({ name, installed, version: null, description: null, icon: null, client: null, problems: [] as Problem[], texts: null, changedFiles: [], error, enabled: false, configured: false, usable: false, approval: null, declaration: null, declarationDigest: null, coreEvents: null, outbound: null, runs: 'nothing' as Runs, afterTurnOff: null, configSchema: null, config: null, requirements: null, configDigest: null, placement: null, placementDigest: null, orderDigest, runtime: notRunning });
		// Stored data whose files are gone is listed, so that an admin can delete it
		const present = new Set(installedPlugins().map(plugin => plugin.id));
		const gone = (await this.pluginStateService.namesWithData()).filter(name => !present.has(name));
		return [...await Promise.all(installedPlugins().map(async installed => {
			if (installed.manifest == null) return notLoaded(installed.id, true, installed.error);
			const manifest = installed.manifest;
			const status = statusOf(manifest);
			const { declaration, digest } = approvalSubject(manifest);
			const afterTurnOff = afterTurnOffOf(manifest);
			const hasCleanup = afterTurnOff.endpoints.length + afterTurnOff.timers.length + afterTurnOff.events.length > 0;
			const problem = status.failure
				?? status.trouble
				?? (status.approval === 'changed' ? `review required: what was approved changed (${status.changed.join(', ')}). Nothing runs, clean-up included, and events that happen meanwhile are not delivered later` : null)
				?? (status.preparing ? 'preparing' : null)
				?? (!status.approved ? null : status.config.ok ? (status.config.missing.length > 0 ? `not set: ${status.config.missing.join(', ')}` : null) : status.config.error);
			// While not configured, only endpoints that run in any state (`run`) still answer
			const runsUnconfigured = afterTurnOff.endpoints.some(endpoint => endpoint.whenDisabled === 'run');
			const runs: Runs = !status.approved || status.failure != null ? 'nothing'
				: status.enabled && status.configured ? 'all'
				: (status.configured ? hasCleanup : runsUnconfigured) ? 'cleanup' : 'nothing';
			return {
				name: installed.id,
				installed: true,
				version: manifest.version,
				description: manifest.description ?? null,
				icon: manifest.icon ?? null,
				client: clientSummaryOf(manifest),
				// Not an `error`: the server side and the words of the plugin work as on any server
				problems: [
					...(manifest.client != null && !clientCodeAllowed() ? [{ kind: 'clientCodeNotAllowed' }] : []),
					...(taken.get(manifest.id) ?? []).map(page => ({ kind: 'pagePathTaken', ...page })),
				] as Problem[],
				texts: pluginFiles(manifest).texts,
				changedFiles: status.changedFiles,
				error: problem,
				enabled: status.enabled,
				configured: status.configured,
				usable: status.usable && !status.preparing,
				approval: { status: status.approval, changed: status.changed },
				declaration,
				declarationDigest: reviewDigest(digest, status.revocations),
				// What the plugin is told about in core, in words: part of what the admin approves
				coreEvents: declaration.subscribes.map(name => ({ name, receives: CORE_EVENTS[name as CoreEventName].receives, whileTurnedOff: CORE_EVENTS[name as CoreEventName].whileOff })),
				outbound: outboundOf(manifest, effectiveConfig(manifest, status.adminConfig)),
				runs,
				afterTurnOff,
				configSchema: manifest.config ?? null,
				config: withoutSecretValues(manifest, status.adminConfig),
				requirements: requirementsOf(manifest, status.adminConfig),
				configDigest: configDigestOf(status.adminConfig),
				placement: { ...effectivePlacement(manifest, status.storedPlacement), ...(orderOf(manifest, status.storedPlacement) === undefined ? {} : { order: orderOf(manifest, status.storedPlacement) }) },
				placementDigest: placementDigestOf(status.storedPlacement),
				orderDigest,
				runtime: runtimeStateOf(status, runs, manifest.component != null),
			};
		})), ...gone.map(name => notLoaded(name, false, 'its files are not there: only its stored data is left'))];
	}

	/**
	 * Deletes what is stored of a plugin: the approval, the settings, those of its users and what it keeps in Valkey.
	 * Not of one that is installed and turned on, and nothing of the files. The approval is revoked first, so that no
	 * process starts anything of it while or after; `revoked` is told what that replaced
	 */
	@bindThis
	public async deleteData(name: string, revoked: (before: Revoked) => void): Promise<'deleted' | 'enabled' | 'unknown'> {
		if (!isPluginId(name)) return 'unknown';
		const installed = installedPlugins().some(plugin => plugin.id === name);
		if (!installed && !(await this.pluginStateService.namesWithData()).includes(name)) return 'unknown';
		const before = await this.pluginStateService.revoke(name, installed);
		if (before === undefined) return 'enabled';
		revoked(before);
		// Also of one whose files are gone while its switch is on
		if (before.enabled) this.tellScreensOff(name);
		await this.revoke(name, before.revocations);
		await deletePluginKeys(this.redisClient, name);
		await this.pluginStateService.deleteData(name, before.revocations);
		this.tryAgain(name);
		return 'deleted';
	}

	@bindThis
	public manifest(pluginId: string): PluginManifest | null {
		return this.plugins.get(pluginId)?.manifest ?? null;
	}

	//#endregion

	//#region Host interfaces

	private reachableKey(pluginId: string, userId: string): string {
		return `plugin:${pluginId}:reachable:${userId}`;
	}

	/**
	 * Stored of who used a plugin is the number of revocations of then, so what was stored before a revocation does
	 * not count after it. A server of before stored the number Valkey counted them with (`reach-epoch`), which need
	 * not be the database's: what it stored counts only for a plugin that neither of the two has seen revoked
	 */
	private async reachableAmongStored({ manifest, status }: Invocation, userIds: string[]): Promise<Set<string>> {
		const [revokedOfBefore, ...stored] = await this.redisClient.mget(`plugin:${manifest.id}:reach-epoch`, ...userIds.map(id => this.reachableKey(manifest.id, id)));
		const asBefore = status.revocations === 0 && revokedOfBefore == null;
		return new Set(userIds.filter((_, i) => stored[i] === reachMark(status.revocations) || (asBefore && stored[i] === '0')));
	}

	/** An instance may still be running when the approval is revoked: nothing of it leaves the server then */
	private async requireStillApproved({ manifest, status }: Invocation): Promise<void> {
		const now = await this.pluginStateService.status(manifest);
		if (!now.approved || now.revocations !== status.revocations) throw new HoniPlugError('the plugin is not approved any more');
	}

	/** What of an invocation the ranges of users are decided by (plugin-scope.ts) */
	private rangeContext(invocation: Invocation): RangeContext {
		return {
			callerId: invocation.caller?.id ?? null,
			subjects: invocation.subjects,
			reachable: userIds => this.reachableAmongStored(invocation, userIds),
		};
	}

	/** The ids among `userIds` this invocation may name */
	private async inScope(invocation: Invocation, userIds: string[]): Promise<string[]> {
		// As `reachableAmongStored`, all of them in one command: one for each would take the thread by the number of ids
		const found = await usersInRanges(this.rangeContext(invocation), userIds, rangesFor('name'));
		const allowed = userIds.filter(id => found.has(id));
		const dropped = userIds.length - allowed.length;
		if (dropped > 0) this.pluginLog(invocation.manifest.id, 'warn', `Plugin "${invocation.manifest.id}" named ${dropped} user(s) outside the scope of the request`);
		return allowed;
	}

	/** Whether the user is in one of the ranges named */
	private async inRanges(invocation: Invocation, userId: string, ranges: readonly string[]): Promise<boolean> {
		return (await usersInRanges(this.rangeContext(invocation), [userId], ranges)).has(userId);
	}

	/** Who a message on a channel can be for (and, for a filtered one, about) when it is for one user */
	private async directPartyAllowed(invocation: Invocation, userId: string): Promise<boolean> {
		return this.inRanges(invocation, userId, rangesFor(invocation.event != null ? 'addressInEvent' : 'address'));
	}

	/** Whether `blockerId` blocks `blockeeId` at this moment, asked of the database: caches can be a minute old */
	@bindThis
	public async blocksNow(blockerId: string, blockeeId: string): Promise<boolean> {
		return this.blockingsRepository.existsBy({ blockerId, blockeeId });
	}

	/** Either of the two blocks the other */
	private async blockBetween(userId: string, otherId: string): Promise<boolean> {
		const [blocked, otherBlocked] = await Promise.all([
			this.cacheService.userBlockingCache.fetch(userId),
			this.cacheService.userBlockingCache.fetch(otherId),
		]);
		return blocked.has(otherId) || otherBlocked.has(userId);
	}

	private async visibleToCaller(invocation: Invocation, userIds: string[], excludeMuted: boolean): Promise<string[]> {
		const me = invocation.caller;
		if (me == null && this.meta.ugcVisibilityForVisitor === 'none') return [];
		const ids = await this.inScope(invocation, userIds);
		if (ids.length === 0) return [];
		const [users, blockers, mutees] = await Promise.all([
			this.usersRepository.findBy({ id: In(ids), isSuspended: false }),
			me ? this.cacheService.userBlockedCache.fetch(me.id) : new Set<string>(),
			me && excludeMuted ? this.cacheService.userMutingsCache.fetch(me.id) : new Set<string>(),
		]);
		const visible = new Set(users
			.filter(user => me != null || this.meta.ugcVisibilityForVisitor !== 'local' || user.host == null)
			.map(user => user.id));
		return ids.filter(id => visible.has(id) && !blockers.has(id) && !mutees.has(id));
	}

	private async getLite(invocation: Invocation, userIds: string[]): Promise<string[]> {
		if (userIds.length > BUDGET.getLiteUsers) throw new HoniPlugError(`at most ${BUDGET.getLiteUsers} users at once`);
		const ids = await this.inScope(invocation, userIds);
		if (ids.length === 0) return [];
		const users = await this.usersRepository.findBy({ id: In(ids), isSuspended: false });
		// The server's rule for visitors holds even if the plugin does not ask through `visible-to-caller`.
		// The users an event between signed-in users names are not shown to a visitor by that
		const betweenUsers = invocation.event != null && CORE_EVENTS[invocation.event].betweenUsers;
		const shown = users.filter(user => invocation.caller != null || (betweenUsers && invocation.subjects.has(user.id)) || this.meta.ugcVisibilityForVisitor === 'all'
			|| (this.meta.ugcVisibilityForVisitor === 'local' && user.host == null));
		const packed = await this.userEntityService.packMany(shown as MiUser[], invocation.caller);
		return ids.flatMap(id => packed.filter(user => user.id === id)).map(user => JSON.stringify(user));
	}

	@bindThis
	private async hostCall(invocation: Invocation, method: string, args: any[]): Promise<unknown> {
		const admitted = admitOutput('arguments', args);
		if (!admitted.ok) throw new HoniPlugError(`refused: ${admitted.problem}`);
		const { manifest, status, caller } = invocation;
		const pluginId = manifest.id;
		const key = (name: string) => `plugin:${pluginId}:data:${name}`;
		const config = () => {
			if (!status.config.ok) throw new HoniPlugError(status.config.error);
			return status.config;
		};

		switch (method) {
			case 'kv.get': return await this.redisClient.get(key(args[0])) ?? undefined;
			case 'kv.set': {
				const [name, value, ttlMs, onlyIfAbsent] = args as [string, string, bigint | undefined, boolean];
				const result = ttlMs === undefined
					? (onlyIfAbsent ? await this.redisClient.set(key(name), value, 'NX') : await this.redisClient.set(key(name), value))
					: (onlyIfAbsent ? await this.redisClient.set(key(name), value, 'PX', Number(ttlMs), 'NX') : await this.redisClient.set(key(name), value, 'PX', Number(ttlMs)));
				return result !== null;
			}
			case 'kv.delete': return (args[0] as string[]).length === 0 ? 0 : await this.redisClient.del(...(args[0] as string[]).map(key));
			case 'kv.expire': return await this.redisClient.pexpire(key(args[0]), Number(args[1])) === 1;
			case 'index.add': await this.redisClient.zadd(key(args[0]), args[1] as number, args[2] as string); return undefined;
			case 'index.remove': return (args[1] as string[]).length === 0 ? 0 : await this.redisClient.zrem(key(args[0]), ...(args[1] as string[]));
			case 'index.count': return await this.redisClient.zcount(key(args[0]), redisBound(args[1], 'min'), redisBound(args[2], 'max'));
			case 'index.range': {
				const [name, min, max, descending, offset, limit] = args as [string, Bound, Bound, boolean, number, number | undefined];
				// An index grows over many calls: what one call gets of it is bounded in members and in length
				const budget = BUDGET.indexRange;
				const most = budget.arrayItems;
				const [from, to] = descending ? [redisBound(max, 'max'), redisBound(min, 'min')] : [redisBound(min, 'min'), redisBound(max, 'max')];
				const found = await rangeWithin(this.redisClient, key(name), { command: descending ? 'zrevrangebyscore' : 'zrangebyscore', from, to, offset, count: Math.min(limit ?? most + 1, most + 1) }, budget.bytes, most);
				// A refusal is paid like the largest answer: what was asked for was read before it was refused
				const largest = { items: most, bytes: budget.bytes };
				if (found === 'bytes') throw new HoniPlugError(`the members are longer than ${budget.bytes} bytes together: ask with a smaller limit or a narrower range`, largest);
				if (found === 'members') throw new HoniPlugError(`more than ${most} members: ask with a limit`, largest);
				const problem = inputProblem(found, budget);
				if (problem != null) throw new HoniPlugError(problem, largest);
				return found;
			}
			case 'index.removeRange': return await this.redisClient.zremrangebyscore(key(args[0]), redisBound(args[1], 'min'), redisBound(args[2], 'max'));

			case 'events.sendToUser': {
				const [userId, type, body] = args as [string, string, string];
				const declared = Object.hasOwn(manifest.userEvents ?? {}, type) ? manifest.userEvents![type] : null;
				if (declared == null) throw new HoniPlugError(`undeclared user event: ${type}`);
				await this.requireStillApproved(invocation);
				if (!await this.inRanges(invocation, userId, declared.to)) throw new HoniPlugError('recipient is outside the declared scope');
				// Dropped without telling the component, which would otherwise learn who blocks whom.
				// A moderator's action reaches its target whatever they block.
				if (caller != null && caller.id !== userId && !invocation.asModerator && await this.blockBetween(userId, caller.id)) return undefined;
				this.globalEventService.publishMainStream(userId, `${pluginId}:${type}` as never, messageFrom(body) as never);
				return undefined;
			}
			case 'events.publish': {
				const [channel, type, body, subject] = args as [string, string, string, string | undefined];
				const events = Object.hasOwn(manifest.channels ?? {}, channel) ? manifest.channels![channel].events : {};
				const declared = Object.hasOwn(events, type) ? events[type] : null;
				if (declared == null) throw new HoniPlugError(`undeclared channel event: ${channel}/${type}`);
				await this.requireStillApproved(invocation);
				if (declared.filter === 'subject' && (subject === undefined || !await this.inRanges(invocation, subject, rangesFor('address')))) {
					throw new HoniPlugError('a filtered event needs the caller or a reachable user as its subject');
				}
				this.globalEventService.publishPluginStream(`${pluginId}:${channel}`, type, {
					body: messageFrom(body),
					subject: declared.filter === 'subject' ? subject! : null,
					actor: declared.filter === 'subject' && !invocation.asModerator ? caller?.id ?? null : null,
					to: null,
				});
				return undefined;
			}
			case 'events.publishTo': {
				const [userId, channel, type, body, subject] = args as [string, string, string, string, string | undefined];
				const events = Object.hasOwn(manifest.channels ?? {}, channel) ? manifest.channels![channel].events : {};
				const declared = Object.hasOwn(events, type) ? events[type] : null;
				if (declared == null) throw new HoniPlugError(`undeclared channel event: ${channel}/${type}`);
				// The admin approves which events can be addressed to one user
				if (declared.toOne !== true) throw new HoniPlugError(`channel event not declared for one user (toOne): ${channel}/${type}`);
				await this.requireStillApproved(invocation);
				if (!await this.directPartyAllowed(invocation, userId)) throw new HoniPlugError('recipient is outside the scope of the request');
				if (declared.filter === 'subject' && (subject === undefined || !await this.directPartyAllowed(invocation, subject))) {
					throw new HoniPlugError('a filtered event needs a user in the scope of the request as its subject');
				}
				this.globalEventService.publishPluginStream(`${pluginId}:${channel}`, type, {
					body: messageFrom(body, 'directMessage'),
					subject: declared.filter === 'subject' ? subject! : null,
					// Whatever the filter: a message for one user does not cross a block with whoever caused it
					actor: !invocation.asModerator ? caller?.id ?? null : null,
					to: userId,
				});
				return undefined;
			}

			case 'users.exists': return (await this.inScope(invocation, [args[0]])).length === 1 && await this.usersRepository.existsBy({ id: args[0] });
			case 'users.visibleToCaller': return this.visibleToCaller(invocation, args[0], args[1]);
			case 'users.getLite': return this.getLite(invocation, args[0]);

			case 'policies.getOfCaller': {
				if (!Object.hasOwn(manifest.policies ?? {}, args[0])) throw new HoniPlugError(`undeclared policy: ${args[0]}`);
				// Also while the plugin is off: its cleanup endpoints may ask
				const policies = await this.roleService.getUserPolicies(caller?.id ?? null, pluginId) as unknown as Record<string, unknown>;
				return JSON.stringify(policies[`${pluginId}:${args[0]}`]);
			}

			case 'config.get': return JSON.stringify(config().forPlugin());
			case 'config.isSet': return config().isSet(args[0]);
			case 'config.isEnabled': return status.usable;

			case 'userSettings.get': {
				// Stricter than the other `users` calls: an id the caller merely put in a param is not enough
				if (!await this.inRanges(invocation, args[0], rangesFor('address'))) throw new HoniPlugError('user is outside the scope of the request');
				return JSON.stringify(await this.pluginStateService.userSettings(args[0], manifest));
			}

			case 'moderation.log': {
				const [type, targetUserId, info] = args as [string, string | undefined, string];
				if (!manifest.moderationLogTypes?.includes(type)) throw new HoniPlugError(`undeclared moderation log type: ${type}`);
				if (!invocation.asModerator || caller == null) throw new HoniPlugError('only a moderator endpoint can write the moderation log');
				await this.requireStillApproved(invocation);
				const target = targetUserId === undefined ? null : await this.usersRepository.findOneByOrFail({ id: (await this.inScope(invocation, [targetUserId]))[0] ?? '' });
				// Who was acted on is filled in by the host, never taken from the plugin
				const { userId: _id, userUsername: _username, userHost: _host, ...rest } = messageFrom(info) as Record<string, unknown>;
				await this.moderationLogService.log(caller, `${pluginId}:${type}` as never, {
					...rest,
					...(target ? { userId: target.id, userUsername: target.username, userHost: target.host } : {}),
				} as never);
				return undefined;
			}

			case 'httpOut.send': {
				const [requestMethod, url, headers, body] = args as [string, string, PluginHttpRequest['headers'], string | undefined];
				await this.requireStillApproved(invocation);
				return sendPluginHttp(manifest, config(), { method: requestMethod, url, headers, body }, { httpRequestService: this.httpRequestService, config: this.config });
			}

			default: throw new HoniPlugError(`unknown host function: ${method}`);
		}
	}

	//#endregion
}
