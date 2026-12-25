// Test plugin of the host: listens to `blockingDeleted`, sends channel messages to one user, and keeps what it was told.
import * as events from 'honi:plugin-host/events@0.2.0';
import * as index from 'honi:plugin-host/scored-index@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';
import { getLite } from 'honi:plugin-host/users@0.2.0';

type Params = { to?: string; about?: string; type?: string; userId?: string };

const CHANNEL = 'news';
const everything = { tag: 'unbounded' } as const;

const record = (list: string, value: string) => {
	const at = index.count(list, everything, everything);
	index.add(list, at, `${at}:${value}`);
};
const recorded = (list: string) => index.range(list, everything, everything, false, 0, undefined).map(entry => entry.slice(entry.indexOf(':') + 1));

const attempt = (send: () => void): string => {
	try {
		send();
		return 'ok';
	} catch (error) {
		return String((error as { payload?: unknown }).payload ?? error);
	}
};

const run = (endpoint: string, callerId: string, { to = '', about = callerId, type = 'one', userId = '' }: Params): unknown => {
	switch (endpoint) {
		case 'relay/hello': return {};
		case 'relay/outsider': kv.set('outsider', userId, undefined, false); return {};
		case 'relay/send': return { result: attempt(() => events.publishTo(to, CHANNEL, type, JSON.stringify({ about }), about)) };
		default: return { events: recorded('events').map(entry => JSON.parse(entry)), refused: recorded('refused') };
	}
};

export const handler = {
	init(): void {},
	handleRequest(endpoint: string, callerId: string, params: string): string {
		return JSON.stringify(run(endpoint, callerId, JSON.parse(params) as Params));
	},
	onEvent(name: string, payload: string): void {
		record('events', JSON.stringify({ name, payload: JSON.parse(payload) }));
		if (name !== 'blockingDeleted') return;
		const { blockerId, blockeeId } = JSON.parse(payload) as { blockerId: string; blockeeId: string };
		// `seen`: whether the host gives this event's handler the user it names
		const body = JSON.stringify({ about: blockerId, seen: getLite([blockerId]).length });
		events.publishTo(blockeeId, CHANNEL, 'one', body, blockerId);
		// Users the event does not name: neither as recipient nor as subject
		const outsider = kv.get('outsider');
		if (outsider === undefined) return;
		record('refused', `${blockerId} ${attempt(() => events.publishTo(outsider, CHANNEL, 'one', body, blockerId))}`);
		record('refused', `${blockerId} ${attempt(() => events.publishTo(blockeeId, CHANNEL, 'one', body, outsider))}`);
	},
	onTimer(): void {},
	shutdown(): void {},
};
