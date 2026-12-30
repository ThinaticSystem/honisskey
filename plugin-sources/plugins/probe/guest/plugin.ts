// A small plugin of a different shape: it asks the host for one thing per call and reports what happened.
import * as config from 'honiplug:host/config@0.2.0';
import * as events from 'honiplug:host/events@0.2.0';
import * as users from 'honiplug:host/users@0.2.0';
import * as kv from 'honiplug:host/kv@0.2.0';
import * as userSettings from 'honiplug:host/user-settings@0.2.0';
import * as moderation from 'honiplug:host/moderation@0.2.0';
import { send } from 'honiplug:host/http-out@0.2.0';

type Params = { op: string; target?: string; url?: string };

const run = ({ op, target = '', url = '' }: Params, me: string): unknown => {
	switch (op) {
		case 'me': return me;
		case 'send-to-caller': return events.sendToUser(me, 'ping', '{}');
		case 'send-to-target': return events.sendToUser(target, 'ping', '{}');
		case 'send-caller-only': return events.sendToUser(target, 'pingCaller', '{}');
		case 'publish-about-target': return events.publish('c', 'subj', '{}', target);
		case 'lite-of-target': return users.getLite([target]).length;
		case 'visible-target': return users.visibleToCaller([target], false).length;
		case 'exists-target': return users.exists(target);
		case 'settings-of-caller': return JSON.parse(userSettings.get(me));
		case 'settings-of-target': return JSON.parse(userSettings.get(target));
		case 'moderation-log': return moderation.log('anything', target, '{}');
		case 'http': return send('GET', url, [], undefined);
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

/** What the manifests of the test plugins that are made from this component add to its config */
const settings = () => JSON.parse(config.get()) as { failInit?: boolean; upstream?: string };

/** Tells the upstream, where there is one, that the code ran */
const report = (what: 'event' | 'timer', name: string): void => {
	const { upstream } = settings();
	if (upstream !== undefined) send('POST', `${upstream}/${what}`, [], JSON.stringify({ name }));
};

export const handler = {
	init(): void {
		if (settings().failInit) throw Object.assign(new Error('failure'), { payload: 'init refused' });
	},
	handleRequest(_endpoint: string, callerId: string, params: string): string {
		try {
			return JSON.stringify({ ok: true, value: run(JSON.parse(params) as Params, callerId) ?? null });
		} catch (error) {
			const payload = (error as { payload?: unknown }).payload;
			return JSON.stringify({ ok: false, error: String(payload ?? error) });
		}
	},
	onEvent(name: string): void { report('event', name); },
	onTimer(name: string): void { report('timer', name); },
};
