/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { announce } from 'honiplug-kit';
import type { Host } from 'honiplug-kit';

/**
 * 起きたことを、画面のどこにいても分かるように、トーストと読み上げで知らせる
 * @param spoken 読み上げる文が違う時の、その文
 */
export function showNotice(host: Pick<Host, 'toast'>, text: string, spoken = text): void {
	host.toast(text);
	announce(spoken);
}
