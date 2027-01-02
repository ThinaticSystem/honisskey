/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Setups } from '../../../test.ts';

const APP_TOKEN = { HONIPLUG_PLUGIN_MOGOMOGO__APP_TOKEN: 'secret-of-sfu' };
const TURN_PASSWORD = { HONIPLUG_PLUGIN_MOGOMOGO__TURN_PASSWORD: 'secret-of-turn' };
/** Another call server, with the example of an adapter for it */
const rooms = { adapter: 'examples/call-server-rooms', env: { HONIPLUG_PLUGIN_MOGOMOGO__API_KEY: 'secret-of-rooms', ...TURN_PASSWORD, MOGOMOGO_TEST_CALL_SERVER: 'rooms' } };

/** Only the server half, with a keep-alive interval that a test can set, and a clean-up every second */
const manifestPatch = {
	client: null,
	config: { properties: { keepAliveIntervalSec: { type: 'number' } } },
	server: { timers: { cleanup: { intervalSec: 1 } } },
};

export default {
	server: [
		{ manifestPatch, env: { ...APP_TOKEN, ...TURN_PASSWORD } },
		{ manifestPatch, ...rooms, files: ['mogomogo.test.ts'] },
	],
	browser: [rooms],
} satisfies Setups;
