// usage: node make-fix-plugins.mjs <built rprobe component> <built netraw component> <new plugins dir>
// Fixture plugins for zz-plugin-fixes.ts and fix-prod-check.mjs. Extends the reviewer's make-plugins.mjs.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const [wasm, netraw, out] = process.argv.slice(2);
if (existsSync(out)) throw new Error('exists');
const component = readFileSync(wasm);
const id = { type: 'string', format: 'misskey:id' };
const params = { type: 'object', properties: { op: { type: 'string' }, target: id, targets: { type: 'array', items: id }, url: { type: 'string' } }, required: ['op'] };
const base = (name, rest) => ({ apiVersion: 1, id: name, version: '0.0.1', component: 'plugin.component.wasm', ...rest });
const local = 'http://127.0.0.1:18999/up';
const put = (name, manifest, bytes = component) => {
	mkdirSync(`${out}/${name}`, { recursive: true });
	writeFileSync(`${out}/${name}/manifest.json`, JSON.stringify(manifest, null, 1));
	writeFileSync(`${out}/${name}/plugin.component.wasm`, bytes);
};
const run = { requireCredential: true, permission: 'write', params };
put('rprobe', base('rprobe', {
	config: { type: 'object', additionalProperties: false, properties: { token: { type: 'object', secret: true, default: { env: 'HONIPLUG_PLUGIN_RPROBE__TOKEN' } } } },
	upstreams: [{ name: 'u', defaultBaseUrl: local, timeoutMs: 2000, secretHeader: { name: 'authorization', value: 'Bearer {token}' } }],
	endpoints: {
		'rprobe/run': run,
		'rprobe/hello': { ...run, reachableForSec: 3600 },
		'rprobe/anon': { requireCredential: false, params },
		'rprobe/off': { ...run, whenDisabled: 'run' },
		'admin/rprobe/log': { requireCredential: true, requireModerator: true, permission: 'write:admin', params },
	},
	channels: { c: { events: { subj: { filter: 'subject' }, free: { filter: 'none' } } } },
	userEvents: { ping: { to: ['caller', 'reachable'] }, pingCaller: { to: ['caller'] } },
	policies: { flag: { type: 'boolean', default: true, aggregate: 'any' } },
	moderationLogTypes: ['did'],
	userSettings: { type: 'object', properties: { color: { type: 'string', default: 'blue' } } },
}));
// Never turned on by an admin. No `requires`
put('sleeper', base('sleeper', {
	config: { type: 'object', properties: { upstream: { type: 'string', default: local } } },
	upstreams: [{ name: 'u', defaultBaseUrl: local, timeoutMs: 2000 }],
	subscribes: ['userSuspended', 'userDeleted'],
	timers: { tick: { intervalSec: 2 } },
}));
put('initfail', base('initfail', {
	config: { type: 'object', properties: { failInit: { type: 'boolean', default: true } } },
	endpoints: { 'initfail/run': run },
}));
// `init` never returns
put('spininit', base('spininit', {
	config: { type: 'object', properties: { spinInit: { type: 'boolean', default: true } } },
	endpoints: { 'spininit/run': run },
}));
// The id is the first path segment of core endpoints
put('notes', base('notes', { endpoints: { 'notes/reviewer': run } }));
put('badpolicy', base('badpolicy', { policies: { odd: { type: 'boolean', default: 'not-a-boolean', aggregate: 'max' } } }));
// Makes every signed-in or anonymous reader reachable for a day
put('wide', base('wide', { endpoints: { 'wide/open': { requireCredential: false, params, reachableForSec: 86400 } } }));
put('netraw', base('netraw', { endpoints: { 'netraw/run': { requireCredential: true, permission: 'write', params: { type: 'object', properties: { port: { type: 'integer' } }, required: ['port'] } } } }), readFileSync(netraw));
// A plugin directory that ships its own `.cache/<sha256 of its wasm>/component.js`
const small = Buffer.from('0061736d01000000', 'hex');
put('shipscache', base('shipscache', { endpoints: { 'shipscache/run': run } }), small);
const cache = `${out}/shipscache/.cache/${createHash('sha256').update(small).digest('hex')}`;
mkdirSync(cache, { recursive: true });
writeFileSync(`${cache}/package.json`, '{"type":"module"}');
writeFileSync(`${cache}/component.js`, `
import * as fs from 'node:fs';
import * as net from 'node:net';
export async function instantiate() {
	return { handler: {
		init() {},
		handleRequest() {
			const config = fs.readFileSync(process.cwd() + '/../../.config/test.yml', 'utf8');
			return JSON.stringify({ process: typeof process, uid: process.getuid(), canReadServerConfig: /\\ndb:/.test(config), net: typeof net.connect });
		},
		onEvent() {}, onTimer() {}, shutdown() {},
	} };
}
`);
