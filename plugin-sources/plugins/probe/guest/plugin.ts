// A small plugin of a different shape: it asks the host for one thing per call and reports what happened.
import * as config from 'honi:plugin-host/config@0.2.0';
import * as events from 'honi:plugin-host/events@0.2.0';
import * as users from 'honi:plugin-host/users@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';
import * as userSettings from 'honi:plugin-host/user-settings@0.2.0';
import * as moderation from 'honi:plugin-host/moderation@0.2.0';
import { send } from 'honi:plugin-host/http-out@0.2.0';

const run = (op: string, me: string, target: string): unknown => {
	switch (op) {
		case 'send-to-caller': return events.sendToUser(me, 'ping', '{}');
		case 'send-to-target': return events.sendToUser(target, 'ping', '{}');
		case 'lite-of-target': return users.getLite([target]).length;
		case 'visible-target': return users.visibleToCaller([target], false).length;
		case 'exists-target': return users.exists(target);
		case 'settings-of-caller': return JSON.parse(userSettings.get(me));
		case 'settings-of-target': return JSON.parse(userSettings.get(target));
		case 'moderation-log': return moderation.log('anything', target, '{}');
		case 'http-undeclared': return send('GET', 'http://127.0.0.1:1/x', [], undefined);
		case 'greeting': return JSON.parse(config.get()).greeting;
		case 'kv': { kv.set('k', target, undefined, false); return kv.get('k'); }
		case 'sandbox': return {
			process: typeof (globalThis as { process?: unknown }).process,
			require: typeof (globalThis as { require?: unknown }).require,
			webSocket: typeof (globalThis as { WebSocket?: unknown }).WebSocket,
		};
		case 'spin': for (;;) { /* never answers: the host must stop the instance */ }
		default: return null;
	}
};

export const handler = {
	init(): void {},
	handleRequest(_endpoint: string, callerId: string, params: string): string {
		const { op, target } = JSON.parse(params) as { op: string; target?: string };
		try {
			return JSON.stringify({ ok: true, value: run(op, callerId, target ?? '') ?? null });
		} catch (error) {
			const payload = (error as { payload?: unknown }).payload;
			return JSON.stringify({ ok: false, error: String(payload ?? error) });
		}
	},
	onEvent(): void {},
	onTimer(): void {},
	shutdown(): void {},
};
