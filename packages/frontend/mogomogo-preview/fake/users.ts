/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { entities } from '../shims/misskey-js.js';

const avatar = (letter: string, from: string, to: string) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${from}"/><stop offset="1" stop-color="${to}"/></linearGradient></defs><rect width="100" height="100" fill="url(#g)"/><text x="50" y="66" font-size="46" font-family="sans-serif" font-weight="700" text-anchor="middle" fill="#fff">${letter}</text></svg>`)}`;

const user = (id: string, username: string, name: string, letter: string, from: string, to: string): entities.UserLite => ({
	id, username, name, host: null, avatarUrl: avatar(letter, from, to),
});

/** プレビューを触っている人 */
export const ME = user('me', 'honi', 'ほに', 'ほ', '#86b300', '#3aa17e');

/** モゴモゴするモックユーザーと、その曲の雰囲気 */
export const MOCK_HOSTS = [
	{ user: user('popo', 'popo', 'ぽぽ', 'ぽ', '#ff7eb3', '#ff758c'), tune: 'lofi' as const, title: 'ローファイのループ' },
	{ user: user('yuzu', 'yuzuhara', 'ゆずはら', 'ゆ', '#f6d365', '#fda085'), tune: 'arp' as const, title: 'シンセのアルペジオ' },
	{ user: user('nyanko', 'nyanko_dj', 'にゃんこDJ', 'に', '#7f7fd5', '#86a8e7'), tune: 'bass' as const, title: 'ベースとキック' },
];

export const ALL_USERS = [ME, ...MOCK_HOSTS.map(h => h.user)];
