/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { reactive } from 'vue';
import { vi } from 'vitest';
import ja from '../../locale.ja-JP.json';
import type { Host, Notice } from 'honiplug-kit';
import type { UserLite } from '../../screen/session/broadcasters.js';

type Params = Record<string, unknown>;
type Answer = (params: Params) => unknown;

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

/** サーバーと本体の画面の偽物 */
export function createFakeHost({ user = {}, policies = {}, settings = {}, answers = {} }: {
	user?: Partial<typeof ME>;
	policies?: Record<string, unknown>;
	settings?: Record<string, unknown>;
	answers?: Record<string, Answer>;
} = {}) {
	let sessions = 0;
	const routes: Record<string, Answer> = {
		'mogomogo/config': () => ({ iceServers: [], maxBitrate: 128_000, keepAliveIntervalSec: 20 }),
		'mogomogo/users': () => [userOf('a'), userOf('b')],
		'mogomogo/show': () => ({ isMogomogoing: true }),
		'mogomogo/speak/start': () => ({ sessionId: `speak-${++sessions}`, sessionDescription: { type: 'answer', sdp: 'answer' } }),
		'mogomogo/listen/start': () => ({ sessionId: `listen-${++sessions}`, tracks: [{ mid: '0' }], requiresImmediateRenegotiation: false, sessionDescription: null }),
		...answers,
	};
	const allowed = reactive<Record<string, unknown>>({ canMogomogo: true, canListenMogomogo: true, ...policies });
	const channels: Record<string, Record<string, (body?: unknown) => void>> = {};
	const stops: (() => void)[] = [];

	const host = {
		id: 'mogomogo',
		user: { ...ME, ...user },
		policy: (name: string) => allowed[name],
		t,
		settings: reactive({ ...settings }),
		api: vi.fn(async (endpoint: string, params: Params = {}) => routes[endpoint]?.(params) ?? null),
		stream: (channel: string, handlers: Record<string, (body?: unknown) => void>) => {
			channels[channel] = handlers;
			return () => {
				delete channels[channel];
			};
		},
		claimAchievement: vi.fn(),
		navigate: vi.fn(),
		toast: vi.fn(),
		confirm: vi.fn(async () => true),
		alert: vi.fn(async () => {}),
		notify: vi.fn(async (_notice: Notice) => true),
		closeNotice: vi.fn(),
		animation: () => true,
		pollingIntervalInMs: null,
		onStop: (stop: () => void) => {
			stops.push(stop);
		},
	};

	return {
		host: host as unknown as Host & typeof host,
		routes,
		allowed,
		channels,
		stop: () => stops.forEach(stop => stop()),
		/** その API を呼んだ時の引数 */
		sent: (endpoint: string) => host.api.mock.calls.filter(([name]) => name === endpoint).map(([, params]) => params),
	};
}

export type FakeHost = ReturnType<typeof createFakeHost>;
