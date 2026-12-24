process.env.NODE_ENV = 'test';
// Temporary probe: what `meta`, `admin/meta`, `i` and a role look like. Run on the unmodified base and on the host without plugins.
import { writeFileSync } from 'node:fs';
import { describe, test } from 'vitest';
import { api, role, signup } from '../utils.js';

/* eslint-disable @typescript-eslint/no-explicit-any */
const call = (path: string, params: any, me?: any) => api(path as never, params as never, me) as Promise<{ status: number; body: any }>;
const volatile = new Set(['id', 'createdAt', 'updatedAt', 'i', 'token', 'lastUsedAt', 'swPublickey', 'proxyAccountName', 'serverRules']);
const normalize = (value: unknown): unknown => Array.isArray(value) ? value.map(normalize)
	: typeof value === 'object' && value !== null ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => a < b ? -1 : 1).map(([k, v]) => [k, volatile.has(k) ? '*' : normalize(v)]))
		: value;

describe('dump', () => {
	test('dump', async () => {
		const root: any = await signup({ username: 'root' });
		const alice = await signup({ username: 'dump_alice' });
		const roleId = (await role(root, {}, {})).id;
		writeFileSync(process.env.DUMP_OUT!, JSON.stringify(normalize({
			meta: (await call('meta', { detail: true })).body,
			adminMeta: (await call('admin/meta', {}, root)).body,
			i: (await call('i', {}, alice)).body,
			role: (await call('admin/roles/show', { roleId }, root)).body,
		}), null, 1));
	});
});
