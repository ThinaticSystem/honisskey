/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { $i } from './i.js';

export function updateCurrentAccount(accountData: Record<string, unknown>) {
	Object.assign($i, accountData);
}
