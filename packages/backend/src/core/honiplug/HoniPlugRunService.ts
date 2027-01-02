/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { randomUUID } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { DI } from '@/di-symbols.js';
import type Logger from '@/logger.js';
import { bindThis } from '@/decorators.js';
import { GlobalEventService, type GlobalEvents } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { HoniPlugHostCallService } from './HoniPlugHostCallService.js';
import { HoniPlugService, pluginDataKey } from './HoniPlugService.js';
import { HoniPlugWorkerRunner } from './HoniPlugWorkerRunner.js';
import type { HoniPlug } from './plugin.js';
import type { HoniPlugInvocation, HoniPlugReply, HoniPlugRunner } from './runner.js';
import type { OnApplicationShutdown } from '@nestjs/common';

/** Someone waits for the answer of a request, so it is refused early. Nobody would repeat an event or a timer */
const MAX_WAIT_OF_REQUEST = 1000 * 3;
const MAX_WAIT = 1000 * 30;
/** Every process of the server hears of an event within this time */
const EVENT_LOCK = 1000 * 2;

/** Runs the code of plugins: for a request, for an event of core, and on a timer */
@Injectable()
export class HoniPlugRunService implements OnApplicationShutdown {
	private logger: Logger;
	private runners = new Map<string, HoniPlugRunner>();
	private timers: NodeJS.Timeout[] = [];
	private readonly processId = randomUUID();

	constructor(
		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.redisForSub)
		private redisForSub: Redis.Redis,

		private globalEventService: GlobalEventService,
		private honiPlugService: HoniPlugService,
		private honiPlugHostCallService: HoniPlugHostCallService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('honiplug');
	}

	/** Only for a process that serves the API: others run no plugins */
	@bindThis
	public start(): void {
		if (this.honiPlugService.plugins.size === 0) return;

		this.redisForSub.on('message', this.onMessage);

		for (const plugin of this.honiPlugService.plugins.values()) {
			void this.warmUp(plugin);

			for (const [name, { intervalSec }] of Object.entries(plugin.manifest.server?.timers ?? {})) {
				const interval = intervalSec * 1000;
				this.timers.push(setInterval(() => this.onTimer(plugin, name, interval), interval));
			}
		}
	}

	@bindThis
	public getFailure(id: string): string | null {
		return this.runners.get(id)?.failure ?? null;
	}

	@bindThis
	public async handleRequest(endpoint: string, params: Record<string, unknown>, invocation: HoniPlugInvocation): Promise<HoniPlugReply> {
		return await this.runnerOf(invocation.plugin).call('handleRequest', [endpoint, invocation.caller?.id, JSON.stringify(params)], invocation, MAX_WAIT_OF_REQUEST);
	}

	private runnerOf(plugin: HoniPlug): HoniPlugRunner {
		let runner = this.runners.get(plugin.id);
		if (runner == null) {
			runner = new HoniPlugWorkerRunner(plugin.files.get(plugin.manifest.server!.component)!, async (invocation, name, args) => {
				try {
					return await this.honiPlugHostCallService.call(invocation, name, args);
				} catch (err) {
					this.logger.warn(`Plugin "${plugin.id}": ${name} was refused or failed: ${(err as Error).message}`, { err });
					throw err;
				}
			});
			this.runners.set(plugin.id, runner);
		}
		return runner;
	}

	/** Starts the plugin before the first call, which would have to wait for that */
	private async warmUp(plugin: HoniPlug): Promise<void> {
		await this.runInBackground(plugin, 'warm-up', [], (runner, invocation) => runner.warmUp(invocation));
	}

	private async onTimer(plugin: HoniPlug, name: string, interval: number): Promise<void> {
		await this.runInBackground(plugin, `timer "${name}"`, [], async (runner, invocation) => {
			// One of the processes does it
			const lock = pluginDataKey(plugin.id, invocation.status.dataId, `timer:${name}`);
			if (await this.redisClient.set(lock, '1', 'PX', interval - 500, 'NX') == null) return;
			return await runner.call('onEvent', ['timer', JSON.stringify({ name })], invocation, MAX_WAIT);
		});
	}

	private onCoreEvent(name: 'userSuspended' | 'userDeleted' | 'blockingDeleted', payload: Record<string, string>): void {
		for (const plugin of this.honiPlugService.plugins.values()) {
			if (!plugin.manifest.server?.subscribes?.includes(name)) continue;
			void this.runInBackground(plugin, name, Object.values(payload), (runner, invocation) =>
				runner.call('onEvent', [name, JSON.stringify(payload)], invocation, MAX_WAIT));
		}
	}

	/** Also while the plugin is turned off, so that it can clean up. A failure is only logged */
	private async runInBackground(
		plugin: HoniPlug,
		what: string,
		subjects: string[],
		run: (runner: HoniPlugRunner, invocation: HoniPlugInvocation) => Promise<HoniPlugReply | void>,
	): Promise<void> {
		if (plugin.manifest.server == null) return;

		try {
			const status = await this.honiPlugService.getStatus(plugin);
			if (!status.approved || status.config.error != null) return;

			const reply = await run(this.runnerOf(plugin), {
				plugin, status, caller: null, subjects: new Set(subjects), isEvent: subjects.length > 0, asModerator: false,
			});
			if (reply != null && !reply.ok) throw new Error(JSON.stringify(reply.error));
		} catch (err) {
			this.logger.error(`Plugin "${plugin.id}": ${what} failed: ${(err as Error).message}`, { err });
		}
	}

	@bindThis
	private async onMessage(_: string, data: string): Promise<void> {
		const { channel, message } = JSON.parse(data);
		if (channel !== 'internal') return;

		const { type, body } = message as GlobalEvents['internal']['payload'];
		if (type === 'honiPlugChanged') {
			if (body.revoked) {
				void this.runners.get(body.id)?.close();
				this.runners.delete(body.id);
			} else {
				const plugin = this.honiPlugService.plugins.get(body.id);
				if (plugin != null) await this.warmUp(plugin);
			}
			return;
		}

		// The process that is first also takes the equal events that follow: it hears of each of them once
		const takeOnce = async () => {
			const holder = await this.redisClient.set(`honiplug:event:${data}`, this.processId, 'PX', EVENT_LOCK, 'NX', 'GET');
			return holder == null || holder === this.processId;
		};

		switch (type) {
			case 'userChangeSuspendedState':
				if (body.isSuspended && await takeOnce()) this.onCoreEvent('userSuspended', { userId: body.id });
				break;
			case 'userChangeDeletedState':
				if (body.isDeleted && await takeOnce()) this.onCoreEvent('userDeleted', { userId: body.id });
				break;
			case 'blockingDeleted':
				if (await takeOnce()) this.onCoreEvent('blockingDeleted', { blockerId: body.blockerId, blockeeId: body.blockeeId });
				break;

			// The screens of plugins then read again what their user may do
			case 'userRoleAssigned':
			case 'userRoleUnassigned':
				if (await takeOnce()) this.globalEventService.publishMainStream(body.userId, 'honiPlugPoliciesChanged');
				break;
			case 'roleCreated':
			case 'roleUpdated':
			case 'roleDeleted':
			case 'policiesUpdated':
				if (await takeOnce()) this.globalEventService.publishBroadcastStream('honiPlugPoliciesChanged', {});
				break;
		}
	}

	@bindThis
	public async onApplicationShutdown(): Promise<void> {
		this.redisForSub.off('message', this.onMessage);
		for (const timer of this.timers) clearInterval(timer);
		await Promise.all([...this.runners.values()].map(runner => runner.close()));
	}
}
