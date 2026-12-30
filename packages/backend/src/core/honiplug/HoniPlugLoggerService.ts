/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How much a plugin can write into the server's log: a number of lines per minute and a length per line.
// A line never contains a line break or another control character, so it cannot pretend to be another line.

import { Injectable } from '@nestjs/common';
import type Logger from '@/logger.js';
import { LoggerService } from '@/core/LoggerService.js';
import { BUDGET } from './misc/budget.js';
import { isObject } from './misc/json.js';
import { admitOutput } from './misc/measure.js';
import type { PluginReply } from './runtime/runner.js';

export const oneLine = (text: string, maxLength: number = BUDGET.log.messageChars): string =>
	// eslint-disable-next-line no-control-regex
	(text.length > maxLength ? `${text.slice(0, maxLength)}…` : text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');

class LogBudget {
	private windows = new Map<string, { since: number; lines: number; dropped: number }>();

	/** Whether another line may be written for `pluginId`; also how many were dropped in the minute before */
	public take(pluginId: string, now = Date.now()): { allowed: boolean; droppedBefore: number } {
		let window = this.windows.get(pluginId);
		let droppedBefore = 0;

		if (window == null || now - window.since >= 60_000) {
			droppedBefore = window?.dropped ?? 0;
			window = { since: now, lines: 0, dropped: 0 };
			this.windows.set(pluginId, window);
		}

		if (window.lines >= BUDGET.log.linesPerMinute) {
			window.dropped++;
			return { allowed: false, droppedBefore };
		}

		window.lines++;
		return { allowed: true, droppedBefore };
	}
}

/** What a plugin says comes back with every key and string on one line */
const cleanForLog = (value: unknown): unknown => typeof value === 'string' ? oneLine(value)
	: Array.isArray(value) ? value.map(cleanForLog)
	: isObject(value) ? Object.fromEntries(Object.entries(value).map(([key, item]) => [oneLine(key, 128), cleanForLog(item)]))
	: value;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

/** Everything a plugin can make the server log goes through here: capped per plugin, one line each */
@Injectable()
export class HoniPlugLoggerService {
	/** For what the host itself has to say: not capped */
	public readonly logger: Logger;
	private readonly budget = new LogBudget();

	constructor(
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('plugin');
	}

	public write(pluginId: string, level: LogLevel, message: string, attributes?: Record<string, unknown>): void {
		const { allowed, droppedBefore } = this.budget.take(pluginId);
		if (droppedBefore > 0) this.logger.warn(`Plugin "${pluginId}": ${droppedBefore} lines were not logged in the minute before`);
		if (!allowed) return;
		this.logger.write({ level, message: oneLine(message), ...(attributes === undefined ? {} : { attributes: attributes as never }) });
	}

	/** A line that the code of the plugin writes */
	public writeOwn(pluginId: string, level: string, message: string, attributes: string | undefined): void {
		let parsed: unknown;
		if (attributes !== undefined) {
			const admitted = admitOutput('message', attributes);
			parsed = admitted.ok ? admitted.value : { raw: attributes };
		}

		// Keys and strings of the plugin's choosing are printed with the line, so they are cleaned like the message
		const cleaned = isObject(parsed) ? cleanForLog(parsed) as Record<string, unknown> : {};
		this.write(pluginId, level as LogLevel, `[${pluginId}] ${message}`, { ...cleaned, 'plugin.id': pluginId });
	}

	/** Says why a call that started has failed, and nothing of one that did not */
	public writeFailure(pluginId: string, what: string, reply: PluginReply): void {
		if (reply.ok) return;
		const admitted = admitOutput('arguments', reply.error);
		this.write(pluginId, 'error', `Plugin "${pluginId}" failed (${what}): ${admitted.ok ? JSON.stringify(admitted.value) : admitted.problem}`);
	}
}
