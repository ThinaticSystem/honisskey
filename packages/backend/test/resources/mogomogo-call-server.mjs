/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The fake of the call server that the built plugin talks to: `rooms` when it was built with that adapter
import { startFakeRooms } from './mogomogo-fake-rooms.mjs';
import { startFakeSfu } from './mogomogo-fake-sfu.mjs';

export const startCallServer = process.env.MOGOMOGO_E2E_CALL_SERVER === 'rooms' ? startFakeRooms : startFakeSfu;
