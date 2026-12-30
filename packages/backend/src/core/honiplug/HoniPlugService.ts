/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// HoniPlug: loads the plugins, starts and stops their WASM components, and answers what the rest of the server asks of
// them. Nothing here knows what a plugin is for. The parts, all in this folder unless named otherwise:
//
//   (this level)  what the rest of Misskey asks, and the services that Nest creates
//   manifest/     what a plugin declares and brings: read from disk, checked, approved
//   runtime/      its component: compiled, limited, run in worker threads
//   calls/        what the running code may ask of the server
//   background/   what runs it when nobody asks: core events and timers
//   misc/         the budget, and small functions about nothing of a plugin
//
//   src/server/api/HoniPlugEndpointService.ts    its endpoints
//   src/server/api/stream/plugin-channel.ts    its stream channels
//   src/server/HoniPlugAssetServerService.ts     the files of its screen
//
// Each folder uses those before it in `misc`, `manifest`, `runtime`, `calls`, `background`, never one after it. Of this
// level they use only the log, the stored state, the settings of users and the table of core events: never this service.
//
// A plugin receives only what it declares: request params, config values and user settings are picked out by
// its schemas, and errors of the host's own parts are not passed on.
//
// A plugin that keeps failing is halted: stored, so that no process runs it until an admin has it tried again or
// another component or version is installed, and administrators are told (runtime/failures.ts, HoniPlugHaltService.ts).
//
// No code of a plugin runs before an admin has approved what it is (by turning it on). Once approved, turning
// it off leaves only what the manifest declares for that state (`whenDisabled`, timers, core events).
// Revoking the approval leaves nothing.

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type { BlockingsRepository } from '@/models/_.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { listPlugins } from './admin-list.js';
import { PluginEventDelivery } from './background/event-delivery.js';
import { PluginTimers } from './background/timers.js';
import { deletePluginKeys, followDeletedMark } from './calls/data.js';
import type { Invocation, Plugin } from './calls/invocation.js';
import { HoniPlugHostCallService } from './calls/HoniPlugHostCallService.js';
import { configDigestOf, withoutSecretValues } from './manifest/config.js';
import { componentHash } from './manifest/files.js';
import { afterTurnOffOf, hasCleanUp, isPluginId, type PluginManifest } from './manifest/manifest.js';
import { prepareValidators } from './manifest/validators.js';
import { secretFields, type ValueSchema } from './manifest/value-schema.js';
import { BUDGET } from './misc/budget.js';
import { messageOf } from './misc/error.js';
import { canonicalJson } from './misc/json.js';
import { HoniPlugHaltService } from './HoniPlugHaltService.js';
import { HoniPlugLoggerService } from './HoniPlugLoggerService.js';
import { HoniPlugStateService, type PluginStatus, type Revoked } from './HoniPlugStateService.js';
import { HoniPlugUserSettingService } from './HoniPlugUserSettingService.js';
import { installedPlugins, pluginCacheRoot, pluginsDir, reloadInstalledPlugins, reserveIds } from './registry.js';
import { isServerSide, ServerHealth } from './runtime/failures.js';
import { permitFrom, revocationWaitMs, type PermitRead } from './runtime/permit.js';
import type { PluginRunner } from './runtime/runner.js';
import { PluginRuntime } from './runtime/runtime.js';
import type { OnApplicationBootstrap, OnApplicationShutdown, OnModuleInit } from '@nestjs/common';

/** What another process says over Valkey, as far as it is about plugins */
type InternalMessage = {
	channel?: string;
	/** Other words of the server have another body, or null */
	message?: { type?: string; body?: { name: string; revocations: number; from: string } | null };
};

const positiveNumber = (value: string | undefined, fallback: number) => Number(value) > 0 ? Number(value) : fallback;

@Injectable()
export class HoniPlugService implements OnModuleInit, OnApplicationBootstrap, OnApplicationShutdown {
	private logger: Logger;
	private plugins = new Map<string, Plugin>();
	private stopHearing: (() => void) | undefined;
	private revocationChecks: NodeJS.Timeout | undefined;
	private closed = false;

	/** What the database and Valkey are seen to do: a failure that is theirs is not counted against a plugin */
	private health: ServerHealth;

	private readonly eventDelivery: PluginEventDelivery;
	private readonly timers: PluginTimers;

	/** Tells its own words apart from those of the other processes */
	private readonly processMark = randomUUID();

	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		@Inject(DI.blockingsRepository)
		private blockingsRepository: BlockingsRepository,

		private globalEventService: GlobalEventService,
		private honiPlugStateService: HoniPlugStateService,
		private honiPlugUserSettingService: HoniPlugUserSettingService,
		private honiPlugHaltService: HoniPlugHaltService,
		private honiPlugLoggerService: HoniPlugLoggerService,
		private honiPlugHostCallService: HoniPlugHostCallService,
	) {
		this.logger = this.honiPlugLoggerService.logger;
		this.health = new ServerHealth([() => this.honiPlugStateService.probe(), async () => this.redisClient.ping()]);

		this.eventDelivery = new PluginEventDelivery({
			plugins: this.plugins,
			systemInvocation: this.systemInvocation,
			readRevocations: this.readRevocations,
			states: honiPlugStateService,
			redisClient,
			globalEvents: globalEventService,
			log: this.honiPlugLoggerService,
		});

		this.timers = new PluginTimers({
			plugins: this.plugins,
			systemInvocation: this.systemInvocation,
			redisClient,
			log: this.honiPlugLoggerService,
		});
	}

	//#region Start and stop

	@bindThis
	public async onModuleInit(): Promise<void> {
		const found = reloadInstalledPlugins();
		if (found.length > 0) prepareValidators();

		for (const { id, dir, manifest, error } of found) {
			if (manifest === null) {
				this.logger.error(`Plugin "${id}" is disabled: ${error}`);
				continue;
			}

			// Without a component there is nothing to run: no instance
			this.plugins.set(id, { manifest, runtime: manifest.component == null ? null : this.runnerOf(manifest, `${dir}/${manifest.component}`) });
		}

		await this.eventDelivery.listen();
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		this.watchRevocations();
		// A test server starts no daemons: a test of what the timers do asks for them
		if (process.env.NODE_ENV === 'test' && process.env.HONIPLUG_TEST_TIMERS === '1') this.startTimers();
		// Before the server answers anything
		await Promise.all(installedPlugins().map(async ({ manifest }) => {
			if (manifest?.config != null && secretFields(manifest.config as ValueSchema).length > 0) await this.forgetSecretValues(manifest);
		}));
	}

	/**
	 * For a process that only works on jobs, before it takes its first one: it runs no plugin, and writes its core
	 * events into lists in Valkey for the processes that do
	 */
	@bindThis
	public forwardOnly(): void {
		this.eventDelivery.forwardOnly();
		clearInterval(this.revocationChecks);
	}

	/**
	 * Starts the approved plugins now instead of at the first call. The server does not wait for this: a
	 * plugin that cannot start is marked unusable and nothing else is affected.
	 */
	@bindThis
	public async warmUp(): Promise<void> {
		this.eventDelivery.startTaking();

		for (const plugin of this.plugins.values()) {
			const { id } = plugin.manifest;
			try {
				const { status } = await this.systemInvocation(plugin.manifest);

				if (status.halted != null) {
					this.logger.warn(`Plugin "${id}" is not run as it is halted: ${status.halted.reason}`);
					continue;
				}

				if (!status.approved) {
					const why = status.approval === 'changed'
						? `what was approved changed (${status.changed.join(', ')}), an admin has to approve it again`
						: 'an admin has not turned it on';
					this.logger.info(`Plugin "${id}" is not run: ${why}`);
					continue;
				}

				// Turned off with no clean-up declared: not even `init` runs
				if (!status.enabled && !hasCleanUp(afterTurnOffOf(plugin.manifest))) continue;

				// A plugin with a bad or incomplete config stays off; Misskey keeps running
				if (!status.config.ok) this.logger.error(`Plugin "${id}" is unavailable: ${status.config.error}`);
				else if (status.config.missing.length > 0) this.logger.warn(`Plugin "${id}" is not configured yet: ${status.config.missing.join(', ')}`);

				await this.start(plugin, status.revocations);
			} catch (err) {
				// The message can quote the plugin
				this.honiPlugLoggerService.write(id, 'error', `Plugin "${id}" cannot be started: ${messageOf(err)}`);
			}
		}
	}

	/** Runs the manifests' timers. Called under the same conditions as the core daemons */
	@bindThis
	public startTimers(): void {
		this.timers.start();
	}

	@bindThis
	public async onApplicationShutdown(): Promise<void> {
		this.timers.close();
		this.closed = true;
		clearInterval(this.revocationChecks);
		this.stopHearing?.();
		this.eventDelivery.close();

		await Promise.all([...this.plugins.values()].map(plugin => plugin.runtime?.close()));
		this.plugins.clear();
	}

	//#endregion

	//#region Endpoints

	/** A plugin with one of these ids is not loaded: they are the first path segments of the endpoints of core */
	@bindThis
	public reserve(names: Iterable<string>): void {
		for (const installed of reserveIds(names)) {
			if (installed.manifest == null && this.plugins.delete(installed.id)) this.logger.error(`Plugin "${installed.id}" is disabled: ${installed.error}`);
		}
	}

	@bindThis
	public loaded(): Plugin[] {
		return [...this.plugins.values()];
	}

	@bindThis
	public async readStatus(manifest: PluginManifest): Promise<PluginStatus> {
		return await this.notingFailure(() => this.honiPlugStateService.status(manifest));
	}

	/** The server is shutting down */
	@bindThis
	public isClosed(): boolean {
		return this.closed;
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
		return plugin != null && (await this.honiPlugStateService.status(plugin.manifest)).usable;
	}

	@bindThis
	public async tokenHas(tokenId: string, permission: string): Promise<boolean> {
		return this.honiPlugStateService.tokenHas(tokenId, permission);
	}

	/** Whether `blockerId` blocks `blockeeId` at this moment, asked of the database: caches can be a minute old */
	@bindThis
	public async blocksNow(blockerId: string, blockeeId: string): Promise<boolean> {
		return this.blockingsRepository.existsBy({ blockerId, blockeeId });
	}

	//#endregion

	//#region Admin

	@bindThis
	public async list() {
		return listPlugins(this.honiPlugStateService);
	}

	@bindThis
	public manifest(pluginId: string): PluginManifest | null {
		return this.plugins.get(pluginId)?.manifest ?? null;
	}

	/**
	 * After an admin changed something: tries a failed or halted plugin again, and starts one that may now run.
	 * `turnedOff`: the change that was just written turned the switch off. `approvedAt`: it approved the plugin, at
	 * this number of revocations
	 */
	@bindThis
	public async applyChanges(pluginId: string, turnedOff = false, approvedAt?: number): Promise<void> {
		// Also of one that no longer loads: a screen of it can still be open
		if (turnedOff) this.tellScreensOff(pluginId);

		// Before anything of this approval is started
		if (approvedAt !== undefined) await followDeletedMark(this.redisClient, pluginId, approvedAt);

		const plugin = this.plugins.get(pluginId);
		if (plugin == null) return;

		await this.honiPlugStateService.clearHalt(pluginId);
		this.tryAgain(pluginId);
		this.globalEventService.publishInternalEvent('honiPlugRetried', { name: pluginId, from: this.processMark });

		await this.startIfActive(plugin);
	}

	/**
	 * Takes the approval of a plugin away, in the database and then everywhere it runs or is shown. `revoked` is told
	 * what that replaced as soon as it is stored. `onlyIfOff`: does nothing and gives nothing while the admin's switch
	 * is on
	 */
	@bindThis
	public async withdrawApproval(pluginId: string, revoked: (before: Revoked) => void, onlyIfOff = false): Promise<Revoked | undefined> {
		const before = await this.honiPlugStateService.revoke(pluginId, onlyIfOff);
		if (before === undefined) return undefined;

		revoked(before);

		// Also of one whose files are gone while its switch is on
		if (before.enabled) this.tellScreensOff(pluginId);
		await this.revoke(pluginId, before.revocations);

		return before;
	}

	/**
	 * After the approval was revoked (`revocations` of the database now): ends the instances and whatever the
	 * revocation should not leave behind. Resolves when nothing of the plugin can start any more
	 */
	@bindThis
	public async revoke(pluginId: string, revocations: number): Promise<void> {
		// Before anything that waits for another server
		this.plugins.get(pluginId)?.runtime?.stop(revocations);
		this.globalEventService.publishInternalEvent('honiPlugChanged', { name: pluginId, revocations });
		// Every permit that was read before the database had the revocation ends within this. Nothing of Valkey is
		// waited for, which may be down: who used the plugin is stored with the number of revocations of then, so
		// the plugin does not reach them after a new approval
		await new Promise<void>(resolve => setTimeout(resolve, revocationWaitMs()));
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
		if (!installed && !(await this.honiPlugStateService.namesWithData()).includes(name)) return 'unknown';

		const before = await this.withdrawApproval(name, revoked, installed);
		if (before === undefined) return 'enabled';

		await deletePluginKeys(this.redisClient, name, before.revocations);
		await this.honiPlugUserSettingService.deleteAll(name);
		await this.honiPlugStateService.deleteData(name, before.revocations);
		this.tryAgain(name);

		return 'deleted';
	}

	//#endregion

	//#region Running a plugin

	/** The one place that chooses what runs components (runtime/runner.ts) */
	private runnerOf(manifest: PluginManifest, componentPath: string): PluginRunner<Invocation> {
		const { id } = manifest;
		const root = pluginsDir();

		const places = {
			componentPath,
			componentSha256: componentHash(manifest),
			// Only the host writes here. It must not be writable by whoever puts files into the plugins directory
			cacheRoot: pluginCacheRoot(root),
			pluginsDir: root,
		};

		const limits = {
			prepareTimeoutMs: positiveNumber(process.env.HONIPLUG_PREPARE_TIMEOUT_MS, 60_000),
			initTimeoutMs: positiveNumber(process.env.HONIPLUG_INIT_TIMEOUT_MS, 10_000),
			memoryBytes: positiveNumber(process.env.HONIPLUG_MAX_MEMORY_MB, 256) * 1024 * 1024,
		};

		return new PluginRuntime<Invocation>(places, limits, {
			systemContext: async () => this.notingFailure(() => this.systemInvocation(manifest)),
			hostCall: this.honiPlugHostCallService.call,
			log: (_, level, message, attributes) => this.honiPlugLoggerService.writeOwn(id, level, message, attributes),
			onFailure: (reason, halted) => {
				this.honiPlugStateService.runStates.setFailure(id, reason);
				if (reason == null) return;
				this.honiPlugLoggerService.write(id, 'error', `Plugin "${id}" is unavailable: ${reason}`);
				if (halted !== undefined) void this.honiPlugHaltService.halt(manifest, `${halted}: ${reason}`);
			},
			onPreparing: preparing => this.honiPlugStateService.runStates.setPreparing(id, preparing),
			onHostFailure: (method, error) => {
				if (isServerSide(error)) this.health.note();
				this.honiPlugLoggerService.write(id, 'warn', `Plugin "${id}": ${method} failed: ${messageOf(error)}`);
			},
			readPermit: this.permitReader(manifest),
			serverTrouble: () => this.health.troubled(),
			onTrouble: reason => {
				this.honiPlugStateService.runStates.setTrouble(id, reason);
				if (reason != null) this.honiPlugLoggerService.write(id, 'warn', `Plugin "${id}" did not start and is tried again: ${reason}`);
			},
		});
	}

	private permitReader(manifest: PluginManifest): PermitRead {
		return async () => {
			const status = await this.readStatus(manifest);
			// Also where the word of a halt was lost: nothing of a halted plugin is started
			return status.approved && status.halted == null ? permitFrom(status) : null;
		};
	}

	/** For what no user asked for: a timer, a core event, the start of an instance */
	@bindThis
	private async systemInvocation(manifest: PluginManifest): Promise<Invocation> {
		const status = await this.honiPlugStateService.status(manifest);
		this.eventDelivery.saw(manifest.id, status.revocations);
		return { manifest, status, caller: null, subjects: new Set(), event: null, asModerator: false };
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

	private async start(plugin: Plugin, revocations: number): Promise<void> {
		if (plugin.runtime == null) return;
		const started = performance.now();
		await plugin.runtime.start(revocations);
		this.logger.info(`Plugin "${plugin.manifest.id}" ${plugin.manifest.version} started in ${Math.round(performance.now() - started)}ms`);
	}

	private async startIfActive(plugin: Plugin): Promise<void> {
		const status = await this.honiPlugStateService.status(plugin.manifest);
		// Not awaited: the reason of a failure is shown in the list
		if (status.active) void this.start(plugin, status.revocations).catch(() => {});
	}

	/** Forgets what this process gave up of a plugin, so that the next call tries it */
	private tryAgain(pluginId: string): void {
		this.honiPlugHaltService.forget(pluginId);
		this.plugins.get(pluginId)?.runtime?.reset();
	}

	//#endregion

	//#region What other processes and the database say

	/**
	 * Ends what a revocation in another process leaves running: told of it, and looked for in the database in case
	 * the word was lost. Nothing of it starts anyway, as the permits end by themselves (runtime/permit.ts)
	 */
	private watchRevocations(): void {
		const onMessage = (_: string, data: string): void => this.hear(data);
		this.redisForSub.on('message', onMessage);
		this.stopHearing = () => this.redisForSub.off('message', onMessage);

		/** A reading that has not come back is not asked for again */
		const reading = new Set<Plugin>();
		this.revocationChecks = setInterval(() => {
			for (const plugin of this.plugins.values()) {
				if (plugin.runtime == null || reading.has(plugin)) continue;
				reading.add(plugin);
				void this.stopIfRevoked(plugin).finally(() => reading.delete(plugin));
			}
			for (const id of this.honiPlugHaltService.haltedHere) void this.lookAtHalt(id);
		}, BUDGET.revocationCheckMs);
		this.revocationChecks.unref();
	}

	private async stopIfRevoked({ manifest, runtime }: Plugin): Promise<void> {
		const revocations = await this.readRevocations(manifest.id);
		if (revocations !== null) runtime?.stop(revocations);
	}

	/** Null when they cannot be read */
	@bindThis
	private async readRevocations(pluginId: string): Promise<number | null> {
		try {
			const revocations = await this.honiPlugStateService.revocations(pluginId);
			this.eventDelivery.saw(pluginId, revocations);
			return revocations;
		} catch (err) {
			this.logger.warn(`The revocations of plugin "${pluginId}" could not be read: ${messageOf(err)}`);
			return null;
		}
	}

	/** Goes on with a plugin that this process halted and whose halt is no longer there, although no word of it came */
	private async lookAtHalt(pluginId: string): Promise<void> {
		const plugin = this.plugins.get(pluginId);
		if (plugin !== undefined && await this.honiPlugHaltService.isGone(plugin.manifest)) this.tryAgain(pluginId);
	}

	/** A word of any process of the server, this one too */
	private hear(data: string): void {
		const { channel, message } = JSON.parse(data) as InternalMessage;
		if (channel !== 'internal' || message?.body == null) return;

		const { name, revocations, from } = message.body;
		switch (message.type) {
			case 'honiPlugChanged':
				this.eventDelivery.saw(name, revocations);
				this.plugins.get(name)?.runtime?.stop(revocations);
				break;
			case 'honiPlugHalted':
				this.plugins.get(name)?.runtime?.stop();
				break;
			case 'honiPlugRetried':
				if (from !== this.processMark) void this.followChange(name);
				break;
			case 'honiPlugEventsForwarded':
				this.eventDelivery.look(name);
				break;
		}
	}

	/** After another process changed a plugin: this one does as that one did */
	private async followChange(pluginId: string): Promise<void> {
		const plugin = this.plugins.get(pluginId);
		if (plugin === undefined) return;

		this.tryAgain(pluginId);

		// One that runs no plugin starts none
		if (!this.eventDelivery.takesEvents) return;

		try {
			await this.startIfActive(plugin);
		} catch (err) {
			this.honiPlugLoggerService.write(pluginId, 'warn', `Plugin "${pluginId}": it could not be started after a change: ${messageOf(err)}`);
		}
	}

	//#endregion

	/**
	 * Tells every screen that is open that the plugin was turned off or revoked, so that it stops there too.
	 * Only the process that wrote it calls this, after the write (for a revocation before `revoke`, which waits),
	 * and only when the write turned the switch off
	 */
	private tellScreensOff(pluginId: string): void {
		this.globalEventService.publishBroadcastStream('pluginDisabled', { id: pluginId });
	}

	/** Takes out of the database what was typed where the manifest has a secret field (an earlier version of it may not have) */
	private async forgetSecretValues(manifest: PluginManifest): Promise<void> {
		try {
			const { adminConfig } = await this.honiPlugStateService.status(manifest);
			const kept = withoutSecretValues(manifest, adminConfig);
			if (canonicalJson(kept) === canonicalJson(adminConfig)) return;

			const written = await this.honiPlugStateService.update(manifest.id, { config: kept, configDigest: configDigestOf(adminConfig) });
			if (!written.ok) return;

			this.logger.warn(`Plugin "${manifest.id}": a value stored where a secret is read from the environment was removed. ` +
				'An admin has to name the variable in its settings');
		} catch (err) {
			// The list and the plugin still never get the value
			this.logger.error(`Plugin "${manifest.id}": stored values of secret settings could not be removed: ${messageOf(err)}`);
		}
	}
}
