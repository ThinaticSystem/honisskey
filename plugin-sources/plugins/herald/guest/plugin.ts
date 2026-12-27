// Test plugin of the host: what a plugin with a server side of its own lifecycle needs, without being one in use.
// A user who joins is remembered, and `gone` is published for them each time a core event names them: the mark is
// kept, so an event that is delivered twice is seen twice.
import * as config from 'honi:plugin-host/config@0.2.0';
import { publish } from 'honi:plugin-host/events@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';
import { send } from 'honi:plugin-host/http-out@0.2.0';

const joined = (userId: string) => `joined:${userId}`;

/** componentize-js turns a thrown value into the `err` case of the `result` through `payload` */
const failure = (payload: unknown) => Object.assign(new Error('failure'), { payload });

const join = (callerId: string) => {
	const { baseUrl } = JSON.parse(config.get()) as { baseUrl: string };
	try {
		send('GET', `${baseUrl}/ring`, [], undefined);
	} catch {
		throw failure({ tag: 'declared', val: 'HERALD_UNAVAILABLE' });
	}
	kv.set(joined(callerId), '1', undefined, false);
};

export const handler = {
	init(): void {},
	handleRequest(_endpoint: string, callerId: string): string {
		join(callerId);
		return '{}';
	},
	onEvent(_name: string, payload: string): void {
		const { userId } = JSON.parse(payload) as { userId: string };
		if (kv.get(joined(userId)) !== undefined) publish('news', 'gone', JSON.stringify({ userId }), undefined);
	},
	onTimer(): void {},
	shutdown(): void {},
};
