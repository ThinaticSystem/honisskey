/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { fakeStream } from '../fake/backend.js';

export function useStream() {
	return fakeStream as never;
}
