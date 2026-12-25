// Test plugin of the host: fills an index with members of a chosen length and reads it back in one call.
import * as index from 'honi:plugin-host/scored-index@0.2.0';

type Params = { index: string; from?: number; count?: number; size?: number; char?: string; descending?: boolean; offset?: number; limit?: number };

const everything = { tag: 'unbounded' } as const;

const fill = ({ index: name, from = 0, count = 0, size = 0, char = 'x' }: Params) => {
	for (let i = from; i < from + count; i++) index.add(name, i, `${i}:`.padEnd(size, char));
	return { ok: true };
};

const range = ({ index: name, descending = false, offset = 0, limit }: Params) => {
	try {
		const found = index.range(name, everything, everything, descending, offset, limit);
		return { ok: true, count: found.length, chars: found.reduce((sum, member) => sum + member.length, 0) };
	} catch (error) {
		return { ok: false, error: String((error as { payload?: unknown }).payload ?? error) };
	}
};

export const handler = {
	init(): void {},
	handleRequest(endpoint: string, _callerId: string, params: string): string {
		return JSON.stringify((endpoint === 'ixprobe/fill' ? fill : range)(JSON.parse(params) as Params));
	},
	onEvent(): void {},
	onTimer(): void {},
	shutdown(): void {},
};
