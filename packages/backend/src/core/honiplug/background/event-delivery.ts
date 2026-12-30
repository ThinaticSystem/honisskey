/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Core events from where they happen to the plugins that subscribe to them. A process that runs plugins gives them
// to its own, and takes what other processes have written. One that only works on jobs writes them into lists in
// Valkey (see background/events.ts for the order and the tries).

import type * as Redis from 'ioredis';
import type { GlobalEventService } from '@/core/GlobalEventService.js';
import type { Invocation, Plugin } from '../calls/invocation.js';
import { CORE_EVENTS, onCoreEvent, type CoreEventName, type CoreEvents } from '../core-events.js';
import type { PluginManifest } from '../manifest/manifest.js';
import { BUDGET } from '../misc/budget.js';
import { HoniPlugError, messageOf } from '../misc/error.js';
import { inputProblem } from '../misc/measure.js';
import { pause } from '../misc/timing.js';
import type { HoniPlugLoggerService } from '../HoniPlugLoggerService.js';
import type { HoniPlugStateService } from '../HoniPlugStateService.js';
import { permitFrom } from '../runtime/permit.js';
import { PluginNotRun } from '../runtime/runner.js';
import { EventList, eventListKey, readEvent, writeEvent, type PluginEvent } from './events.js';

/** What the delivery needs of the service that runs the plugins */
export type EventDeliveryNeeds = {
	/** Every plugin that is loaded, by id. The service adds to it and takes from it */
	plugins: ReadonlyMap<string, Plugin>;
	/** An invocation for no user, with the status as it is now */
	systemInvocation: (manifest: PluginManifest) => Promise<Invocation>;
	/** Reads the number of revocations of a plugin now and passes it to `saw`. Does not reject */
	readRevocations: (pluginId: string) => Promise<unknown>;

	states: Pick<HoniPlugStateService, 'status'>;
	redisClient: Pick<Redis.Redis, 'multi' | 'lpop'>;
	globalEvents: Pick<GlobalEventService, 'publishInternalEvent'>;
	log: HoniPlugLoggerService;
};

const isSubscriber = ({ runtime, manifest }: Plugin): boolean => runtime != null && (manifest.subscribes ?? []).length > 0;

export class PluginEventDelivery {
	private lists = new Map<Plugin, EventList>();
	/** The most revocations of each plugin that this process has read or been told of */
	private seenRevocations = new Map<string, number>();
	private unsubscribes: (() => void)[] = [];
	private checks: NodeJS.Timeout | undefined;
	/** This process runs plugins: it takes the events that others have written */
	private taking = false;
	/** This process runs no plugin: its core events are written for the processes that do */
	private forwarding = false;
	private closed = false;

	constructor(private readonly needs: EventDeliveryNeeds) {}

	/**
	 * Hears of core events from now on. The numbers of revocations are read before any can happen (see `approvalAt`);
	 * one that cannot be read is not waited for again
	 */
	public async listen(): Promise<void> {
		const subscribers = [...this.needs.plugins.values()].filter(isSubscriber);
		await Promise.all(subscribers.map(({ manifest }) => this.needs.readRevocations(manifest.id)));
		for (const name of Object.keys(CORE_EVENTS) as CoreEventName[]) {
			this.unsubscribes.push(onCoreEvent(name, payload => this.notify(name, payload)));
		}
	}

	/** Notes a number of revocations that was read or told of */
	public saw(pluginId: string, revocations: number): void {
		this.seenRevocations.set(pluginId, Math.max(revocations, this.seenRevocations.get(pluginId) ?? 0));
	}

	/** For a process that runs no plugin */
	public forwardOnly(): void {
		this.forwarding = true;
	}

	/** For a process that runs plugins: also takes what was written while no such process ran */
	public startTaking(): void {
		this.taking = true;
		const takeAll = () => {
			for (const plugin of this.needs.plugins.values()) if (isSubscriber(plugin)) this.listOf(plugin).look();
		};

		takeAll();
		this.checks = setInterval(takeAll, BUDGET.events.takeEveryMs);
		this.checks.unref();
	}

	public get takesEvents(): boolean {
		return this.taking;
	}

	/** Another process has written an event for the plugin */
	public look(pluginId: string): void {
		const plugin = this.needs.plugins.get(pluginId);
		if (this.taking && plugin !== undefined) this.listOf(plugin).look();
	}

	public close(): void {
		this.closed = true;
		clearInterval(this.checks);
		for (const unsubscribe of this.unsubscribes) unsubscribe();
		for (const list of this.lists.values()) list.close();
	}

	/** Puts the event on the list of every subscribed plugin. Waits for nothing: core goes on at once */
	private notify<TName extends CoreEventName>(name: TName, payload: CoreEvents[TName]): void {
		const at = Date.now();
		for (const plugin of this.needs.plugins.values()) {
			if (plugin.runtime == null || !plugin.manifest.subscribes?.includes(name)) continue;
			this.listOf(plugin).add({ name, payload, at, revocations: this.approvalAt(plugin.manifest, at, name) });
		}
	}

	/** Read when the event happens, however long it then waits: see `PluginEvent.revocations` */
	private async approvalAt(manifest: PluginManifest, at: number, name: CoreEventName): Promise<number | null> {
		// From before the event: it stands for the number when the database cannot be read now. A later reading
		// could be of an approval that was given after a revocation which came after the event
		const seen = this.seenRevocations.get(manifest.id);

		for (let round = 1; !this.closed && Date.now() - at <= BUDGET.events.maxAgeMs; round++) {
			try {
				const { status } = await this.needs.systemInvocation(manifest);
				return status.approved ? status.revocations : null;
			} catch (err) {
				this.needs.log.write(manifest.id, 'warn',
					`Plugin "${manifest.id}": the approval could not be read when ${name} happened: ${messageOf(err)}`);
				if (seen !== undefined) return seen;
				await pause(round);
			}
		}

		return null;
	}

	private listOf(plugin: Plugin): EventList {
		let list = this.lists.get(plugin);
		if (list === undefined) {
			const { id } = plugin.manifest;
			list = new EventList(
				event => this.forwarding ? this.forward(plugin, event) : this.give(plugin, event),
				() => this.take(plugin),
				why => this.needs.log.write(id, 'warn', `Plugin "${id}": ${why}`));
			this.lists.set(plugin, list);
		}

		return list;
	}

	/** Always true: an event that may have been written is not written again */
	private async forward(plugin: Plugin, event: PluginEvent): Promise<boolean> {
		const { id } = plugin.manifest;
		const revocations = await event.revocations;
		if (revocations === null) return true;

		const most = BUDGET.events.forwarded;
		try {
			const [[error, length] = []] = await this.needs.redisClient.multi()
				.rpush(eventListKey(id), writeEvent(event, revocations))
				.ltrim(eventListKey(id), -most, -1)
				.pexpire(eventListKey(id), BUDGET.events.maxAgeMs)
				.exec() ?? [];
			if (error != null) throw error;
			if (Number(length) > most) this.needs.log.write(id, 'warn', `Plugin "${id}": more than ${most} events wait: the oldest was thrown away`);
			this.needs.globalEvents.publishInternalEvent('honiPlugEventsForwarded', { name: id });
		} catch (err) {
			this.needs.log.write(id, 'error',
				`Plugin "${id}": ${event.name} may not have been written and is not written again: ${messageOf(err)}`);
		}

		return true;
	}

	/** One event is taken by one process only */
	private async take(plugin: Plugin): Promise<PluginEvent | null> {
		if (!this.taking) return null;

		const { id } = plugin.manifest;
		try {
			for (let text; (text = await this.needs.redisClient.lpop(eventListKey(id))) != null;) {
				const event = readEvent(text);
				if (event !== null) return event;
				this.needs.log.write(id, 'warn', `Plugin "${id}": an event that could not be read was thrown away`);
			}
		} catch (err) {
			this.needs.log.write(id, 'warn', `Plugin "${id}": the events that wait could not be taken: ${messageOf(err)}`);
		}

		return null;
	}

	/** False when this server's side kept it from starting */
	private async give(plugin: Plugin, event: PluginEvent): Promise<boolean> {
		const { name, payload } = event;
		const { id } = plugin.manifest;
		const approvedAt = await event.revocations;
		if (approvedAt === null || plugin.runtime == null || !plugin.manifest.subscribes?.includes(name)) return true;

		/** The users the event is about */
		const named = 'userId' in payload ? [payload.userId] : [payload.blockerId, payload.blockeeId];
		let invocation: Invocation;
		try {
			invocation = { ...await this.needs.systemInvocation(plugin.manifest), subjects: new Set(named), event: name };
		} catch (err) {
			this.needs.log.write(id, 'warn', `Plugin "${id}": the approval could not be read to give it ${name}: ${messageOf(err)}`);
			return false;
		}

		const { status } = invocation;
		if (status.revocations !== approvedAt) {
			this.needs.log.write(id, 'info', `Plugin "${id}": ${name} was thrown away: the approval was revoked after it happened`);
			return true;
		}

		const { whileOff } = CORE_EVENTS[name];
		// What cleans up waits for a halted plugin until it is tried again or too old. The rest is thrown away
		if (status.halted != null && whileOff && status.approved && status.configured) return false;
		// Only an event for cleaning up reaches a plugin that is turned off
		if (whileOff ? !status.approved || !status.configured || status.failure != null : !status.usable) return true;

		return await this.run(plugin, event, invocation);
	}

	/** Runs the code of the plugin for the event. False when it did not start and is to be tried again */
	private async run({ manifest, runtime }: Plugin, { name, payload, at }: PluginEvent, invocation: Invocation): Promise<boolean> {
		const { id } = manifest;
		try {
			const problem = inputProblem(payload, BUDGET.coreEvent);
			if (problem != null) throw new HoniPlugError(problem);

			const until = performance.now() + at + BUDGET.events.maxAgeMs - Date.now();
			const reply = await runtime!.call('onEvent', [name, JSON.stringify(payload)], invocation, { permit: permitFrom(invocation.status), until });
			this.needs.log.writeFailure(id, `event ${name}`, reply);
		} catch (err) {
			if (err instanceof PluginNotRun && err.why === 'host') return false;
			// Halted while this one waited for it: kept, as in `give`
			if (err instanceof PluginNotRun && CORE_EVENTS[name].whileOff && await this.isHalted(manifest)) return false;
			this.needs.log.write(id, 'error', `Plugin "${id}" failed to handle ${name}: ${messageOf(err)}`);
		}

		return true;
	}

	/** False when it cannot be read */
	private async isHalted(manifest: PluginManifest): Promise<boolean> {
		const status = await this.needs.states.status(manifest).catch(() => null);
		return status?.halted != null;
	}
}
