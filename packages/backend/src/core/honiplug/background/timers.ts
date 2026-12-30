/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The timers that manifests declare. Of all the processes of a server that run timers, one runs each round of a timer

import type * as Redis from 'ioredis';
import { pluginKey } from '../calls/data.js';
import type { Invocation, Plugin } from '../calls/invocation.js';
import type { PluginManifest } from '../manifest/manifest.js';
import { messageOf } from '../misc/error.js';
import { pause, pauseMs } from '../misc/timing.js';
import type { HoniPlugLoggerService } from '../HoniPlugLoggerService.js';
import { permitFrom } from '../runtime/permit.js';
import { PluginNotRun } from '../runtime/runner.js';

/** What the timers need of the service that runs the plugins */
export type TimerNeeds = {
	/** Every plugin that is loaded, by id. The service adds to it and takes from it */
	plugins: ReadonlyMap<string, Plugin>;
	/** An invocation for no user, with the status as it is now */
	systemInvocation: (manifest: PluginManifest) => Promise<Invocation>;
	redisClient: Pick<Redis.Redis, 'set'>;
	log: HoniPlugLoggerService;
};

export class PluginTimers {
	private timers: NodeJS.Timeout[] = [];
	private closed = false;

	constructor(private readonly needs: TimerNeeds) {}

	public start(): void {
		for (const { manifest } of this.needs.plugins.values()) {
			for (const [name, { intervalSec }] of Object.entries(manifest.timers ?? {})) {
				const timer = setInterval(() => void this.run(manifest.id, name).catch(err => {
					this.needs.log.write(manifest.id, 'error', `Timer "${name}" of plugin "${manifest.id}" failed: ${messageOf(err)}`);
				}), intervalSec * 1000);
				timer.unref();
				this.timers.push(timer);
			}
		}
	}

	public close(): void {
		this.closed = true;
		for (const timer of this.timers) clearInterval(timer);
	}

	/** One round of a timer. Rejects with what kept the code from starting */
	public async run(pluginId: string, name: string): Promise<void> {
		const plugin = this.needs.plugins.get(pluginId);
		if (plugin?.runtime == null) return;

		const intervalMs = (plugin.manifest.timers?.[name]?.intervalSec ?? 1) * 1000;
		// What this server's side keeps from starting is tried again within this round only: the next one is another
		const until = performance.now() + intervalMs - 500;
		let locked = false;

		for (let round = 1; ; round++) {
			let calling = false;
			try {
				const invocation = await this.needs.systemInvocation(plugin.manifest);
				const { approved, configured, failure } = invocation.status;
				if (!approved || !configured || failure != null) return;

				// One process per interval, however many processes run timers
				if (!locked && await this.needs.redisClient.set(pluginKey(pluginId, 'timer', name), '1', 'PX', Math.max(intervalMs - 500, 500), 'NX') == null) return;

				locked = true;
				calling = true;
				this.needs.log.writeFailure(
					pluginId,
					`timer ${name}`,
					await plugin.runtime.call('onTimer', [name], invocation, { permit: permitFrom(invocation.status), until }),
				);
				return;
			} catch (err) {
				const notStarted = !calling || (err instanceof PluginNotRun && err.why === 'host');
				if (!notStarted || this.closed || performance.now() + pauseMs(round) >= until) throw err;
			}
			await pause(round);
		}
	}
}
