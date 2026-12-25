// Test plugin of the host: a part that only publishes to everyone, and counts the core events it is told (it subscribes to none).
import { publish } from 'honi:plugin-host/events@0.2.0';
import * as kv from 'honi:plugin-host/kv@0.2.0';

export const handler = {
	init(): void {},
	handleRequest(endpoint: string, callerId: string): string {
		if (endpoint === 'crier/say') publish('news', 'one', JSON.stringify({ about: callerId }), callerId);
		return JSON.stringify({ told: kv.get('told') ?? null });
	},
	onEvent(name: string): void {
		kv.set('told', name, undefined, false);
	},
	onTimer(): void {},
	shutdown(): void {},
};
