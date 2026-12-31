/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Test plugin of the host: asks for one thing per call and reports what happened, also what it may not have
import * as config from 'honiplug:host/config@0.2.0';
import * as events from 'honiplug:host/events@0.2.0';
import * as kv from 'honiplug:host/kv@0.2.0';
import * as moderation from 'honiplug:host/moderation@0.2.0';
import * as policies from 'honiplug:host/policies@0.2.0';
import * as index from 'honiplug:host/scored-index@0.2.0';
import * as users from 'honiplug:host/users@0.2.0';
import { send } from 'honiplug:host/http-out@0.2.0';

type Params = { op: string; target?: string; to?: string; type?: string; url?: string };

const all = { tag: 'unbounded' } as const;
const settings = () => JSON.parse(config.get()) as { failInit?: boolean; greeting?: string };

/** Takes memory until there is no more. Gives how many MiB it got */
const grow = (): number => {
	const kept: Uint8Array[] = [];
	try {
		for (;;) kept.push(new Uint8Array(16 * 1024 * 1024));
	} catch {
		return kept.length * 16;
	}
};

const run = ({ op, target = '', to = '', type = 'about', url = '' }: Params, me: string): unknown => {
	switch (op) {
		case 'hello': return settings().greeting;
		case 'config': return JSON.parse(config.get());
		case 'policy': return JSON.parse(policies.getOfCaller('limit'));
		case 'set': return kv.set('value', target, undefined, false);
		case 'get': return kv.get('value') ?? null;
		case 'told': return index.range('told', all, all, false, 0, undefined);

		case 'send-user-event': return events.sendToUser(target, type, '{}');
		case 'publish': return events.publish('news', type, JSON.stringify({ target }), target);
		case 'publish-to': return events.publishTo(to, 'news', type, JSON.stringify({ target }), target);
		case 'publish-much': return events.publish('news', 'plain', JSON.stringify('x'.repeat(2 * 1024 * 1024)), undefined);
		case 'users': return { exists: users.exists(target), visible: users.visibleToCaller([target], true).length, lite: users.getLite([target]).length };
		case 'moderation-log': return moderation.log('checked', target, '{}');
		case 'http': return send('GET', url, [{ name: 'authorization', value: 'own' }], undefined);

		case 'globals': return ['process', 'require', 'WebSocket'].filter(name => typeof (globalThis as Record<string, unknown>)[name] !== 'undefined');
		case 'spin': for (;;) { /* the host has to end this */ }
		case 'grow': return grow();
		default: return null;
	}
};

export const handler = {
	init(): void {
		if (settings().failInit) throw Object.assign(new Error('failure'), { payload: 'init refused' });
	},
	handleRequest(_endpoint: string, callerId: string, params: string): string {
		try {
			return JSON.stringify({ ok: true, value: run(JSON.parse(params) as Params, callerId) ?? null });
		} catch (error) {
			return JSON.stringify({ ok: false, error: String((error as { payload?: unknown }).payload ?? error) });
		}
	},
	onEvent(name: string, payload: string): void {
		index.add('told', Date.now(), JSON.stringify({ name, at: Date.now(), ...JSON.parse(payload) }));
		if (name !== 'blockingDeleted') return;
		const { blockerId, blockeeId } = JSON.parse(payload) as { blockerId: string; blockeeId: string };
		events.publishTo(blockeeId, 'news', 'about', JSON.stringify({ target: blockerId }), blockerId);
	},
	onTimer(): void {},
};
