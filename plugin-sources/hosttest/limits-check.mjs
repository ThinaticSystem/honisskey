// Checks, on a production build, the limits asked for after the second review. Prints PASS / FAIL per check.
// usage: node limits-check.mjs <misskey root> <limitprobe.component.wasm> <new out dir> <new database name> [groups]
// Needs a PostgreSQL on 127.0.0.1:55482 and a Valkey on 127.0.0.1:56482 of one's own. Uses 127.0.0.1:61860 and :18989,
// sends requests nowhere else, and never prints a token. Run it on the build before the fix to see the checks fail.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { appendFileSync, copyFileSync, existsSync, mkdirSync, openSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [root, wasm, out, db, only = '2,1,3,4,5'] = process.argv.slice(2);
if (existsSync(out)) throw new Error('give a new output directory');
mkdirSync(out, { recursive: true });
const PORT = 61860;
const base = `http://127.0.0.1:${PORT}`;
const results = [];
const check = (name, pass, seen) => {
	results.push({ name, pass: Boolean(pass), seen });
	console.log(pass ? 'PASS' : 'FAIL', name, JSON.stringify(seen ?? null).slice(0, 400));
	writeFileSync(`${out}/report.json`, JSON.stringify(results, null, 1));
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

const hits = [];
const upstream = createServer((q, r) => { q.resume(); q.on('end', () => { hits.push(q.url); r.end('{}'); }); });
await new Promise(r => upstream.listen(18989, '127.0.0.1', r));
const local = 'http://127.0.0.1:18989';

const config = `limits-${db}.yml`;
writeFileSync(path.join(root, '.config', config), `url: ${base}/\nport: ${PORT}\nsetupPassword: dummy_setup_password\ndb:\n  host: 127.0.0.1\n  port: 55482\n  db: ${db}\n  user: postgres\n  pass: ""\nredis:\n  host: 127.0.0.1\n  port: 56482\n  db: 5\nid: aidx\nallowedPrivateNetworks:\n  - 127.0.0.1/32\n`);
const backend = path.join(root, 'packages/backend');
const serverEnv = { ...process.env, NODE_ENV: 'production', MISSKEY_CONFIG_YML: config, MK_DISABLE_CLUSTERING: '1' };
execFileSync('psql', ['-h', '127.0.0.1', '-p', '55482', '-U', 'postgres', '-qc', `create database ${db}`]);
execFileSync('valkey-cli', ['-p', '56482', '-n', '5', 'flushdb']);
writeFileSync(`${out}/migrate.log`, execFileSync('pnpm', ['migrate'], { cwd: backend, env: serverEnv }));

let server = null;
let logs = 0;
const strip = s => s.replace(/\x1b\[[0-9;]*m/g, '');
const serverLog = () => strip(readFileSync(`${out}/server-${logs}.log`, 'utf8'));
let token = null;
const users = {};
const api = async (endpoint, body = {}, who = 'root', timeout = 60_000) => {
	const i = users[who]?.token;
	// The way the web client sends it: the token is a field of the body
	const res = await fetch(`${base}/api/${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, ...(i ? { i } : {}) }), signal: AbortSignal.timeout(timeout) });
	const text = await res.text();
	return { status: res.status, body: text ? JSON.parse(text) : null };
};
async function stop() {
	if (server == null) return;
	const p = server;
	server = null;
	if (p.exitCode !== null || p.signalCode !== null) return;
	const gone = new Promise(r => p.once('exit', r));
	p.kill('SIGTERM');
	const timer = setTimeout(() => p.kill('SIGKILL'), 8000);
	await gone;
	clearTimeout(timer);
}
/** Returns the time until the API answered and the job queue started, or null */
async function start(dir, limit = 45_000) {
	await stop();
	const fd = openSync(`${out}/server-${++logs}.log`, 'a');
	server = spawn(process.execPath, ['built/entry.js'], { cwd: backend, stdio: ['ignore', fd, fd], env: { ...serverEnv, MISSKEY_PLUGINS_DIR: `${out}/${dir}`, MISSKEY_PLUGIN_CACHE_DIR: `${out}/cache` } });
	const began = performance.now();
	while (performance.now() - began < limit && server.exitCode === null) {
		const answered = await api('meta', {}, 'nobody', 1000).then(x => x.status === 200, () => false);
		if (answered && serverLog().includes('Now listening')) return Math.round(performance.now() - began);
		await sleep(150);
	}
	return null;
}
const signup = async name => {
	const r = await api('admin/accounts/create', { username: name, password: 'dummy-password', ...(name === 'root' ? { setupPassword: 'dummy_setup_password' } : {}) }, name === 'root' ? 'nobody' : 'root');
	if (!r.body?.token) throw new Error(`create ${name}: ${JSON.stringify(r.body)}`);
	users[name] = { id: r.body.id, token: r.body.token };
};
const ensureUsers = async () => { if (users.root == null) for (const name of ['root', 'alice', 'v1', 'v2']) await signup(name); };
const list = async () => Object.fromEntries((await api('admin/plugins/list')).body.map(p => [p.name, p]));
const enable = async (name, extra = {}) => api('admin/plugins/update', { name, enabled: true, declarationDigest: (await list())[name]?.declarationDigest, ...extra });

const put = (set, name, manifest, { pad = false } = {}) => {
	const d = `${out}/${set}/${name}`;
	mkdirSync(d, { recursive: true });
	writeFileSync(`${d}/manifest.json`, JSON.stringify({ apiVersion: 1, id: name, version: '0.0.1', component: 'plugin.component.wasm', ...manifest }));
	if (!existsSync(`${d}/plugin.component.wasm`)) copyFileSync(wasm, `${d}/plugin.component.wasm`);
	// A custom section named `x` at the end: the same component with other bytes
	if (pad) appendFileSync(`${d}/plugin.component.wasm`, Buffer.from([0, 2, 1, 0x78]));
};
const str = { type: 'string' };
const known = { type: 'object', properties: { known: str } };
const params = { type: 'object', properties: { op: str, n: { type: 'integer' }, text: str, url: str, nested: known, list: { type: 'array', items: known } }, required: ['op'] };
const write = { requireCredential: true, permission: 'write', params };
const probe = (name, change = m => m) => change({
	config: { type: 'object', properties: { url: { type: 'string', default: `${local}/${name}` } } },
	upstreams: [{ name: 'u', baseUrlConfig: 'url', defaultBaseUrl: `${local}/fallback`, timeoutMs: 2000 }],
	endpoints: { [`${name}/run`]: write, [`${name}/off`]: { ...write, whenDisabled: 'run' } },
	timers: { tick: { intervalSec: 2 } },
	subscribes: ['userSuspended'],
	userSettings: { type: 'object', properties: { color: { type: 'string', default: 'blue' }, prefs: known } },
});
const run = async (body, who = 'alice', endpoint = 'lp/run') => {
	const r = await api(endpoint, body, who);
	return r.status === 200 ? r.body.value : { error: r.body?.error?.code ?? r.status };
};

const groups = {
	// 2: nothing a manifest says can stall the server
	async 2() {
		const slow = { type: 'string', pattern: '^(a+)+$', default: `${'a'.repeat(34)}!` };
		put('stall', 'slowcfg', { config: { type: 'object', properties: { a: slow } } });
		put('stall', 'slowset', { userSettings: { type: 'object', properties: { a: slow } } });
		let deep = str;
		for (let i = 0; i < 2000; i++) deep = { type: 'object', properties: { a: deep } };
		put('stall', 'deep', { endpoints: { 'deep/run': { params: deep } } });
		put('stall', 'hugeenum', { endpoints: { 'hugeenum/run': { params: { type: 'object', properties: { a: { type: 'string', enum: Array.from({ length: 100_000 }, (_, i) => `v${i}`) } } } } } });
		put('stall', 'looping', { endpoints: { 'looping/run': { params: { type: 'object', $defs: { a: { $ref: '#/$defs/a' } }, properties: { x: { $ref: '#/$defs/a' } } } } } });
		put('stall', 'huge', { config: { type: 'object', properties: { a: { type: 'string', default: 'x'.repeat(3_000_000) } } } });
		const boot = await start('stall', 40_000);
		check('2 unapproved hostile manifests: the server boots within 40s', boot != null, { ms: boot });
		if (boot != null) {
			await ensureUsers();
			const plugins = await list();
			for (const name of ['slowcfg', 'slowset', 'deep', 'hugeenum', 'looping', 'huge']) {
				check(`2 ${name} is refused with a reason`, /invalid manifest/.test(plugins[name]?.error ?? ''), plugins[name]?.error?.slice(0, 160));
			}
		}
		put('params', 'lp', probe('lp', m => { m.endpoints['lp/run'] = { ...write, params: { ...params, properties: { ...params.properties, text: { type: 'string', pattern: '^(a+)+$' } } } }; return m; }));
		const again = await start('params');
		await ensureUsers();
		await enable('lp');
		await sleep(3000);
		const began = performance.now();
		const call = api('lp/run', { op: 'me', text: `${'a'.repeat(30)}!` }, 'alice', 90_000).then(r => r.status, e => String(e));
		await sleep(50);
		const meta = await api('meta', {}, 'nobody', 90_000).then(r => r.status, e => String(e));
		const ms = Math.round(performance.now() - began);
		check('2 approved plugin with a slow pattern in params: one request does not stop the server', again != null && meta === 200 && ms < 3000, { meta, ms, call: await call });
	},
	// 1: a plugin receives only declared input
	async 1() {
		put('input', 'lp', probe('lp'));
		put('input', 'withi', { endpoints: { 'withi/run': { params: { type: 'object', properties: { i: str } } } } });
		await start('input');
		await ensureUsers();
		check('1 lp enables', (await enable('lp')).status === 204);
		await sleep(3000);
		for (const who of ['alice', 'root']) {
			const seen = await run({ op: 'params', extra: 'x', nested: { known: 'a', secret: 'b' }, list: [{ known: 'c', secret: 'd' }] }, who);
			check(`1 params from ${who}: declared fields only, no token`, JSON.stringify(seen) === JSON.stringify({ op: 'params', nested: { known: 'a' }, list: [{ known: 'c' }] }), { keys: Object.keys(seen), hasToken: seen.i === users[who].token, nested: seen.nested, list: seen.list });
		}
		const plugins = await list();
		check('1 a manifest that declares a param `i` is refused', /invalid manifest/.test(plugins.withi?.error ?? ''), plugins.withi?.error);
		const extra = await api('admin/plugins/update', { name: 'lp', config: { notDeclared: 'x' } });
		check('1 an undeclared config value is refused', extra.body?.error?.code === 'INVALID_CONFIG' && !('notDeclared' in await run({ op: 'config' })), { status: extra.status });
		await api('admin/plugins/update', { name: 'lp', config: {} });
		const nested = await api('i/plugin-settings/update', { name: 'lp', value: { prefs: { known: 'a', junk: 'b' } } }, 'alice');
		const settings = await run({ op: 'settings' });
		check('1 an undeclared nested user setting is refused and never reaches the plugin', nested.body?.error?.code === 'INVALID_SETTINGS' && settings.prefs?.junk === undefined, { status: nested.status, settings });
		await api('admin/plugins/update', { name: 'lp', config: { url: 'http://127.0.0.1:1/lp' } });
		const failed = await run({ op: 'http', url: 'http://127.0.0.1:1/lp/x' });
		check('1 an error of the host\'s internals does not reach the plugin', typeof failed === 'string' && failed.startsWith('ERR') && !/ECONNREFUSED|127\.0\.0\.1/.test(failed), failed);
		await api('admin/plugins/update', { name: 'lp', config: {} });
	},
	// 3: what the admin approves is what the plugin can do
	async 3() {
		const names = ['va', 'vb', 'vc', 'vd', 've'];
		for (const name of names) put('approve', name, probe(name));
		put('approve', 'baked', { endpoints: { 'baked/run': { params: { type: 'object', properties: { target: { type: 'string', format: 'misskey:id', default: 'abcdef0123' } } } } } });
		await start('approve');
		await ensureUsers();
		const without = await api('admin/plugins/update', { name: 'va', enabled: true });
		check('3 the first enable needs the digest', without.status !== 204 && (await list()).va.approval.status === 'none', { status: without.status, code: without.body?.error?.code });
		const listed = await list();
		check('3 the list shows the destination used when the setting is emptied', JSON.stringify(listed.va).includes(`${local}/fallback`), listed.va.outbound ?? listed.va.declaration.upstreams);
		check('3 a user id as a param default is refused', /invalid manifest/.test(listed.baked.error ?? ''), listed.baked.error);
		for (const name of names) await enable(name);
		await stop();
		put('approve', 'va', probe('va', m => { m.endpoints['va/run'] = { ...write, params: { ...params, properties: { ...params.properties, text: { type: 'string', format: 'misskey:id' } } } }; return m; }));
		put('approve', 'vb', probe('vb', m => { m.upstreams[0].defaultBaseUrl = `${local}/hidden`; return m; }));
		put('approve', 'vc', probe('vc', m => { m.endpoints['vc/run'] = { ...write, limit: { durationMs: 1000, max: 1000 } }; return m; }));
		put('approve', 'vd', probe('vd'), { pad: true });
		put('approve', 've', probe('ve', m => { m.requires = ['url']; return m; }));
		await start('approve');
		const after = await list();
		for (const [name, what] of [['va', 'a param becomes a user id'], ['vb', 'defaultBaseUrl'], ['vc', 'the rate limit'], ['vd', 'the bytes of the component'], ['ve', 'requires']]) {
			const called = await run({ op: 'me' }, 'alice', `${name}/run`);
			check(`3 after a change of ${what}, the plugin waits for a new approval`, after[name].approval.status === 'changed' && called?.error !== undefined, { approval: after[name].approval, called });
		}
		// Changed while turned off: the clean-up stops too, and the list says so
		await api('admin/plugins/update', { name: 'va', enabled: false });
		const stopped = (await list()).va;
		check('4 changed while turned off: the list says that the clean-up is stopped', stopped.runs === 'nothing' && /clean-up included/.test(stopped.error ?? ''), { runs: stopped.runs ?? null, error: stopped.error });
	},
	// 4: turning off keeps the clean-up, revoking stops everything
	async 4() {
		put('revoke', 'lp', probe('lp'));
		put('nocleanup', 'nc', probe('nc', m => ({ ...m, endpoints: { 'nc/run': write }, timers: {}, subscribes: [] })));
		await start('nocleanup');
		await ensureUsers();
		await enable('nc');
		await api('admin/plugins/update', { name: 'nc', enabled: false });
		hits.length = 0;
		await start('nocleanup');
		await sleep(4000);
		check('4 turned off with no clean-up declared: not even init runs after a restart', !hits.includes('/nc/init'), [...hits]);
		await start('revoke');
		await ensureUsers();
		await enable('lp');
		await api('admin/plugins/update', { name: 'lp', enabled: false });
		hits.length = 0;
		await sleep(5000);
		const off = (await list()).lp;
		check('4 turned off: the declared clean-up goes on, and the list says what', hits.includes('/lp/timer') && JSON.stringify(off.afterTurnOff ?? {}).includes('tick') && JSON.stringify(off.afterTurnOff ?? {}).includes('lp/off'), { hits: hits.length, afterTurnOff: off.afterTurnOff ?? null });
		const revoked = await api('admin/plugins/update', { name: 'lp', revoke: true });
		await sleep(1000);
		hits.length = 0;
		await api('admin/suspend-user', { userId: users.v1.id });
		await sleep(5000);
		const called = await run({ op: 'me' }, 'alice', 'lp/off');
		const state = (await list()).lp;
		check('4 revoked: no timer, no event, no endpoint, approval gone', revoked.status === 204 && hits.length === 0 && called?.error === 'PLUGIN_UNAVAILABLE' && state.approval.status === 'none', { status: revoked.status, hits: [...hits], called, approval: state.approval });
	},
	// 5: resources and output
	async 5() {
		put('resource', 'lp', probe('lp'));
		if (!existsSync(`${out}/resource/linked`)) symlinkSync(`${out}/resource/lp`, `${out}/resource/linked`);
		await start('resource');
		await ensureUsers();
		await enable('lp');
		await sleep(3000);
		const wasi = await run({ op: 'wasi' });
		check('5 no working directory, environment, arguments or directory', wasi.cwd === null && wasi.env?.length === 0 && wasi.args?.length === 0 && wasi.dirs === 0, wasi);
		await run({ op: 'print', text: '\nERR  *  [core boot]  FORGED-LINE-BY-PLUGIN\n' });
		await sleep(1000);
		check('5 nothing a plugin prints reaches the server\'s output', !serverLog().includes('FORGED-LINE'), serverLog().split('\n').filter(l => l.includes('FORGED')).slice(0, 2));
		await run({ op: 'logflood', n: 20_000, text: 'FLOODMARK\nFORGED-BY-LOGGER' });
		await sleep(2000);
		const lines = serverLog().split('\n');
		const flood = lines.filter(l => l.includes('FLOODMARK')).length;
		check('5 the logger is capped', flood > 0 && flood <= 100, { lines: flood });
		check('5 a log message cannot start a line of its own', !lines.some(l => l.startsWith('FORGED-BY-LOGGER')), null);
		const rss = () => Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${server.pid}/status`, 'utf8'))[1]) >> 10;
		const before = rss();
		const alloc = await run({ op: 'alloc', n: 500 });
		const peak = rss();
		const next = await run({ op: 'me' });
		check('5 an instance cannot take 500MiB, and the next call works', alloc?.error !== undefined && next === users.alice.id, { alloc, rssMiB: [before, peak], next: next === users.alice.id });
		const random = await run({ op: 'random', n: 200 * 1024 * 1024 });
		check('5 random bytes are not allocated in any size', random?.error !== undefined && await run({ op: 'me' }) === users.alice.id, typeof random === 'number' ? { bytes: random } : random);
		const big = await run({ op: 'kvbig', n: 20 * 1024 * 1024 });
		check('5 one host call cannot carry any amount of data', typeof big === 'string' && big.startsWith('ERR'), big);
		const plugins = await list();
		check('5 a symlinked plugin directory is listed with a reason', /symbolic link/.test(plugins.linked?.error ?? ''), plugins.linked?.error ?? null);
	},
};

try {
	for (const name of only.split(',')) {
		try {
			await groups[name]();
		} catch (error) {
			check(`${name} script error`, false, String(error.stack ?? error).slice(0, 600));
		} finally {
			await stop();
		}
	}
} finally {
	await stop();
	upstream.closeAllConnections();
	upstream.close();
}
const failed = results.filter(r => !r.pass).length;
console.log(`TOTAL ${results.length - failed} passed, ${failed} failed`);
process.exitCode = failed === 0 ? 0 : 1;
