/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How much a plugin can write into the server's log: a number of lines per minute and a length per line.
// A line never contains a line break or another control character, so it cannot pretend to be another line.

const LINES_PER_MINUTE = 120;
const MAX_MESSAGE_LENGTH = 2000;

export const oneLine = (text: string, maxLength = MAX_MESSAGE_LENGTH): string =>
	// eslint-disable-next-line no-control-regex
	(text.length > maxLength ? `${text.slice(0, maxLength)}…` : text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ');

export class LogBudget {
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
		if (window.lines >= LINES_PER_MINUTE) {
			window.dropped++;
			return { allowed: false, droppedBefore };
		}
		window.lines++;
		return { allowed: true, droppedBefore };
	}
}
