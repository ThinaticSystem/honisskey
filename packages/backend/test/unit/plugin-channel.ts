/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// When the subscription of a plugin's channel ends or is refused

import * as assert from 'node:assert';
import { EventEmitter } from 'node:events';
import { describe, test } from 'vitest';
import { PluginStreamChannel } from '@/server/api/stream/plugin-channel.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Setup = { token?: { id: string } | null; requireCredential?: boolean; tokenHas?: () => Promise<boolean>; isUsable?: () => Promise<boolean> };

function channel({ token = null, requireCredential = true, tokenHas = async () => true, isUsable = async () => true }: Setup = {}) {
	const subscriber = new EventEmitter();
	const sent: string[] = [];
	const ended: string[] = [];
	const asked: string[][] = [];
	let made: PluginStreamChannel;
	const connection = {
		user: { id: 'me' },
		token,
		subscriber,
		sendMessageToWs: (_: string, payload: { type: string }) => { sent.push(payload.type); },
		disconnectChannel: (id: string) => {
			ended.push(id);
			made.dispose();
		},
	};
	const host = { isUsable, tokenHas: async (tokenId: string, permission: string) => { asked.push([tokenId, permission]); return await tokenHas(); } };
	const spec = { pluginId: 'p', requireCredential, events: { news: { filter: 'none' as const } } };
	made = new PluginStreamChannel({ id: 'a', connection: connection as any }, 'p:c', spec, host as any, {} as any, {} as any);
	const revoke = (name: string) => subscriber.emit('internal', { type: 'pluginChanged', body: { name, revocations: 1 } });
	const publish = () => subscriber.emit('pluginStream:p:c', { type: 'news', body: { subject: null, actor: null, to: null, body: {} } });
	return { made, subscriber, sent, ended, asked, revoke, publish };
}

const settled = () => new Promise(resolve => setImmediate(resolve));

describe('the stream channel of a plugin', () => {
	test('a revocation of its plugin ends it, and nothing more arrives', async () => {
		const { made, subscriber, sent, ended, revoke, publish } = channel();
		assert.strictEqual(await made.init(), true);
		publish();
		await settled();
		revoke('p');
		publish();
		await settled();
		assert.deepStrictEqual([sent, ended, subscriber.eventNames()], [['news'], ['a'], []]);
	});

	test('a revocation of another plugin leaves it', async () => {
		const { made, sent, ended, revoke, publish } = channel();
		await made.init();
		revoke('q');
		publish();
		await settled();
		assert.deepStrictEqual([sent, ended], [['news'], []]);
	});

	test('a revocation that comes while it is being joined refuses it', async () => {
		let answer!: (usable: boolean) => void;
		const { made, sent, revoke, publish } = channel({ isUsable: () => new Promise<boolean>(resolve => answer = resolve) });
		const joining = made.init();
		revoke('p');
		answer(true);
		assert.strictEqual(await joining, false);
		publish();
		await settled();
		assert.deepStrictEqual(sent, []);
	});

	// The connection holds the token as it was when it was opened
	test('a token that has lost the permission since the connection was opened is refused', async () => {
		const { made, asked } = channel({ token: { id: 't' }, tokenHas: async () => false });
		assert.strictEqual(await made.init(), false);
		assert.deepStrictEqual(asked, [['t', 'read:plugin:p']]);
	});

	test.each([
		['a token that still has it', { token: { id: 't' } }, 1],
		['a channel that asks for no credential', { token: { id: 't' }, requireCredential: false, tokenHas: async () => false }, 0],
		['a login without a token', {}, 0],
	] as [string, Setup, number][])('%s is joined', async (_, setup, reads) => {
		const { made, asked } = channel(setup);
		assert.strictEqual(await made.init(), true);
		assert.strictEqual(asked.length, reads);
	});
});
