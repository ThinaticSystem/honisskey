// Test plugin: asks the host for things, to see where the host (not the plugin) draws the line.
// Derived from the reviewer's plugin (review/results/reviewer-tests/plugin.ts).
import * as config from 'honi:plugin-host/config@0.2.0';
import * as events from 'honi:plugin-host/events@0.2.0';
import * as users from 'honi:plugin-host/users@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';
import * as userSettings from 'honi:plugin-host/user-settings@0.2.0';
import * as moderation from 'honi:plugin-host/moderation@0.2.0';
import { send } from 'honi:plugin-host/http-out@0.2.0';

type P = { op: string; target?: string; targets?: string[]; url?: string };
const fail = (payload: unknown) => Object.assign(new Error('failure'), { payload });
const run = ({ op, target = '', targets = [], url = '' }: P, me: string | undefined): unknown => {
	switch (op) {
		case 'lite': return users.getLite([target]).length;
		case 'lite-many': return users.getLite(targets).length;
		case 'visible': return users.visibleToCaller([target], false).length;
		case 'exists': return users.exists(target);
		case 'send': return events.sendToUser(target, 'ping', '{"from":"plugin"}') ?? 'sent';
		case 'send-caller-only': return events.sendToUser(target, 'pingCaller', '{}') ?? 'sent';
		case 'settings': return JSON.parse(userSettings.get(target));
		case 'publish-subject': return events.publish('c', 'subj', '{}', target) ?? 'sent';
		case 'publish-free': return events.publish('c', 'free', JSON.stringify({ about: target }), undefined) ?? 'sent';
		case 'modlog': return moderation.log('did', target, '{"userId":"forged","note":"x"}') ?? 'logged';
		case 'config': return JSON.parse(config.get());
		case 'http': return send('GET', url, [{ name: 'authorization', value: 'guest-value' }], undefined);
		case 'kv-get': return kv.get(target) ?? null;
		case 'me': return me ?? null;
		default: return null;
	}
};

export const handler = {
	init(): void {
		const c = JSON.parse(config.get()) as { failInit?: boolean; spinInit?: boolean };
		if (c.failInit) throw fail('init refused');
		if (c.spinInit) for (;;) { /* never returns: the host must give up */ }
	},
	handleRequest(_endpoint: string, callerId: string | undefined, params: string): string {
		try {
			return JSON.stringify({ ok: true, value: run(JSON.parse(params) as P, callerId) ?? null });
		} catch (error) {
			return JSON.stringify({ ok: false, error: String((error as { payload?: unknown }).payload ?? error) });
		}
	},
	onEvent(name: string, payload: string): void {
		const { upstream } = JSON.parse(config.get()) as { upstream?: string };
		if (upstream) send('POST', `${upstream}/event`, [], JSON.stringify({ name, payload: JSON.parse(payload) as unknown, enabled: config.isEnabled() }));
	},
	onTimer(name: string): void {
		const { upstream } = JSON.parse(config.get()) as { upstream?: string };
		if (upstream) send('POST', `${upstream}/timer`, [], JSON.stringify({ name, enabled: config.isEnabled() }));
	},
	shutdown(): void {},
};
