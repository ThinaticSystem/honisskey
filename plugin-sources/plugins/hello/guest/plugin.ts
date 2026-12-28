/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The smallest plugin with a server side: one endpoint that answers with a setting.
import * as config from 'honiplug:host/config@0.2.0';

export const handler = {
	init(): void {},
	handleRequest(): string {
		const { greeting } = JSON.parse(config.get()) as { greeting: string };
		return JSON.stringify({ greeting });
	},
	onEvent(): void {},
	onTimer(): void {},
	shutdown(): void {},
};
