/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as harness from 'honiplug-test/screen';
import ja from '../../locale.ja-JP.json';
import type { Answer } from 'honiplug-test/screen';
import type { UserLite } from '../../screen/session/broadcasters.js';

type Params = Record<string, unknown>;

export const ME = { id: 'me', username: 'me', name: 'わたし', host: null, avatarUrl: 'https://example.com/me.png', token: 'token', isAdmin: false, isModerator: false };
export const userOf = (id: string) => ({ id, username: id, name: id.toUpperCase(), host: null, avatarUrl: `https://example.com/${id}.png` }) as UserLite;

/** ja-JP の文 */
export function t(key: string, args: Record<string, unknown> = {}): string {
	const found = key.split('.').reduce<unknown>((words, part) => (words as Params | undefined)?.[part], ja);
	if (typeof found !== 'string') throw new Error(`no such words: ${key}`);
	return found.replace(/\{(\w+)\}/g, (whole, name) => name in args ? String(args[name]) : whole);
}

/** API がエラーで答える時の値 */
export const apiError = (code: string) => Object.assign(new Error(code), { code, id: 'id' });
export const refuseWith = (code: string): Answer => () => {
	throw apiError(code);
};

/** モゴモゴの API が、うまく答えるサーバー */
export function createFakeHost({ user = {}, policies = {}, settings = {}, answers = {} }: {
	user?: Partial<typeof ME>;
	policies?: Record<string, unknown>;
	settings?: Record<string, unknown>;
	answers?: Record<string, Answer>;
} = {}) {
	let sessions = 0;

	return harness.createFakeHost({
		id: 'mogomogo',
		title: t('mogomogo'),
		user: { ...ME, ...user },
		policies: { canMogomogo: true, canListenMogomogo: true, ...policies },
		settings,
		t,
		answers: {
			'mogomogo/config': () => ({ iceServers: [], maxBitrate: 128_000, keepAliveIntervalSec: 20 }),
			'mogomogo/users': () => [userOf('a'), userOf('b')],
			'mogomogo/show': () => ({ isMogomogoing: true }),
			'mogomogo/speak/start': () => ({ sessionId: `speak-${++sessions}`, sessionDescription: { type: 'answer', sdp: 'answer' } }),
			'mogomogo/listen/start': () => ({ sessionId: `listen-${++sessions}`, tracks: [{ mid: '0' }], requiresImmediateRenegotiation: false, sessionDescription: null }),
			...answers,
		},
	});
}
