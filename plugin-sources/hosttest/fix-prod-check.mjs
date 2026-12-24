// usage: node fix-prod-check.mjs <misskey root> <fixture plugins dir> <new output dir> <db name>
// Production build (`node built/entry.js`) against the review findings that need a restart or NODE_ENV=production:
// R-02 (timers, events, re-approval), R-03 (boot and job queue), R-06 (private addresses, proxy), R-01 (cache place).
// It only records what it observes, so the same script can be run before and after the fix.
// Needs PostgreSQL 127.0.0.1:55432 and Redis 127.0.0.1:56419 of the work directory. Stops the servers it started by PID.
import { execFileSync, spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { connect } from 'node:net';
import { cpSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

const [root, fixtures, out, db] = process.argv.slice(2);
if (existsSync(out)) throw new Error('give a new output directory');
mkdirSync(out, { recursive: true });
const backend = path.join(root, 'packages/backend');
const plugins = path.resolve(out, 'plugins');
// `spininit` is added later: placing it alone already held up the old host
cpSync(fixtures, plugins, { recursive: true, filter: source => path.basename(source) !== 'spininit' });
const cacheDir = path.resolve(out, 'cache');
const base = 'http://127.0.0.1:61840';
const report = { db, steps: {} };
const note = (name, value) => { report.steps[name] = value; console.log(name, JSON.stringify(value)); writeFileSync(`${out}/report.json`, JSON.stringify(report, null, 2)); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const hits = [];
const upstream = createServer((request, response) => { request.resume(); request.on('end', () => { hits.push(request.url); response.end('{}'); }); });
await new Promise(resolve => upstream.listen(18999, '127.0.0.1', resolve));
let tunnels = 0;
const proxy = createServer();
proxy.on('connect', (request, client) => {
	tunnels++;
	const [host, port] = request.url.split(':');
	const target = connect(Number(port), host, () => { client.write('HTTP/1.1 200 Connection Established\r\n\r\n'); target.pipe(client); client.pipe(target); });
	target.on('error', () => client.destroy());
	client.on('error', () => target.destroy());
});
await new Promise(resolve => proxy.listen(18997, '127.0.0.1', resolve));

const config = (name, extra) => {
	const file = `fix-${db}-${name}.yml`;
	writeFileSync(path.join(root, '.config', file), `url: ${base}/\nport: 61840\nsetupPassword: dummy_setup_password\ndb:\n  host: 127.0.0.1\n  port: 55432\n  db: ${db}\n  user: postgres\n  pass: ""\nredis:\n  host: 127.0.0.1\n  port: 56419\n  db: 5\nid: aidx\n${extra}`);
	return file;
};
const plain = config('plain', '');
const allow = config('allow', 'allowedPrivateNetworks:\n  - 127.0.0.1/32\n');
const proxiedStrict = config('proxy-strict', 'proxy: http://127.0.0.1:18997\n');
const proxied = config('proxy', 'allowedPrivateNetworks:\n  - 127.0.0.1/32\nproxy: http://127.0.0.1:18997\n');
execFileSync('psql', ['-h', '127.0.0.1', '-p', '55432', '-U', 'postgres', '-c', `create database ${db}`]);
execFileSync('valkey-cli', ['-p', '56419', '-n', '5', 'flushdb']);
writeFileSync(`${out}/migrate.log`, execFileSync('pnpm', ['migrate'], { cwd: backend, env: { ...process.env, MISSKEY_CONFIG_YML: plain, NODE_ENV: 'production' } }));

let server = null;
let token = null;
let starts = 0;
let log = () => '';
const api = async (endpoint, body = {}) => {
	const response = await fetch(`${base}/api/${endpoint}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...body, ...(token ? { i: token } : {}) }), signal: AbortSignal.timeout(100_000) });
	const text = await response.text();
	return { status: response.status, body: text ? JSON.parse(text) : null };
};
async function start(configFile, env = {}) {
	const file = `${out}/server-${++starts}.log`;
	const fd = openSync(file, 'a');
	const started = performance.now();
	server = spawn(process.execPath, ['built/entry.js'], {
		cwd: backend,
		env: { ...process.env, NODE_ENV: 'production', MISSKEY_CONFIG_YML: configFile, MK_DISABLE_CLUSTERING: '1', MISSKEY_PLUGINS_DIR: plugins, MISSKEY_PLUGIN_CACHE_DIR: cacheDir, PLUGIN_RPROBE__TOKEN: 'dummy-secret-token', ...env },
		stdio: ['ignore', fd, fd],
	});
	log = () => readFileSync(file, 'utf8').replace(/\x1b\[[0-9;]*m/g, '');
	const result = { pid: server.pid, apiMs: null, bootDoneMs: null };
	while (performance.now() - started < 45_000 && server.exitCode === null) {
		if (result.apiMs === null && await api('meta').then(r => r.status === 200, () => false)) result.apiMs = Math.round(performance.now() - started);
		// Printed after the server and the job queue have both started
		if (log().includes('Now listening')) { result.bootDoneMs = Math.round(performance.now() - started); break; }
		await sleep(100);
	}
	return result;
}
async function stop() {
	if (!server) return;
	const exited = server.exitCode !== null ? Promise.resolve() : new Promise(resolve => server.once('exit', resolve));
	server.kill('SIGTERM');
	const timer = setTimeout(() => server.kill('SIGKILL'), 10_000);
	await exited;
	clearTimeout(timer);
	server = null;
}
const listed = async name => {
	const plugin = (await api('admin/plugins/list')).body?.find?.(p => p.name === name);
	return plugin ? { enabled: plugin.enabled, usable: plugin.usable, approval: plugin.approval?.status ?? null, error: plugin.error, digest: plugin.declarationDigest } : null;
};
const enable = async (name, withDigest = true) => {
	const digest = (await listed(name))?.digest;
	const res = await api('admin/plugins/update', { name, enabled: true, ...(withDigest ? { declarationDigest: digest } : {}) });
	return res.body?.error?.code ?? res.status;
};
const disable = name => api('admin/plugins/update', { name, enabled: false }).then(r => r.status);
const request = async url => {
	hits.length = 0;
	const res = await api('rprobe/run', { op: 'http', url });
	return { status: res.status, pluginResult: res.body?.ok ?? null, code: res.body?.error?.code ?? null, upstreamHits: hits.length };
};
const callsIn = async ms => { hits.length = 0; await sleep(ms); return hits.length; };
const step = async (name, run) => { try { await run(); } catch (err) { note(`${name} (script error)`, String(err)); } finally { await stop(); } };

try {
	await step('S1', async () => {
		note('S1 boot', await start(plain));
		token = (await api('admin/accounts/create', { username: 'root', password: 'dummy-password', setupPassword: 'dummy_setup_password' })).body.token;
		note('R-02 calls by never-enabled timer plugin in 7s', await callsIn(7000));
		const victim = (await api('admin/accounts/create', { username: 'victim', password: 'dummy-password' })).body;
		hits.length = 0;
		await api('admin/suspend-user', { userId: victim.id });
		await sleep(1500);
		note('R-02 calls after a suspension (never enabled)', hits.filter(url => url.endsWith('/event')).length);
		note('enable rprobe', await enable('rprobe'));
		note('R-06 private address, default config', await request('http://127.0.0.1:18999/up/x'));
		note('enable sleeper, then disable', [await enable('sleeper'), await disable('sleeper')]);
		note('R-01 cache files inside the plugin directory', existsSync(`${plugins}/rprobe/.cache`));
	});
	await step('S2', async () => {
		note('S2 boot', await start(allow));
		note('R-06 private address listed in allowedPrivateNetworks', await request('http://127.0.0.1:18999/up/x'));
		note('R-02 calls by the once-enabled, now disabled timer plugin in 7s (cleanup)', await callsIn(7000));
		const victim = (await api('admin/accounts/create', { username: 'victim2', password: 'dummy-password' })).body;
		hits.length = 0;
		await api('admin/suspend-user', { userId: victim.id });
		await sleep(1500);
		note('R-02 calls for one suspension (once enabled)', hits.filter(url => url.endsWith('/event')).length);
		await api('admin/plugins/update', { name: 'rprobe', config: {} });
		note('approval after a config value change', await listed('rprobe'));
	});
	await step('S3', async () => {
		note('S3 boot', await start(proxied));
		tunnels = 0;
		note('R-06 with the core proxy setting', { ...await request('http://127.0.0.1:18999/up/x'), tunnels });
		await stop();
		await start(proxiedStrict);
		tunnels = 0;
		note('R-06 private address through the proxy, not allowed', { ...await request('http://127.0.0.1:18999/up/x'), tunnels });
	});
	await step('S4', async () => {
		cpSync(path.join(fixtures, 'spininit'), path.join(plugins, 'spininit'), { recursive: true });
		for (const name of ['rprobe', 'sleeper']) {
			const file = `${plugins}/${name}/manifest.json`;
			const manifest = JSON.parse(readFileSync(file, 'utf8'));
			manifest.timers = { tick: { intervalSec: 2 } };
			if (name === 'sleeper') manifest.timers.more = { intervalSec: 2 };
			writeFileSync(file, JSON.stringify(manifest));
		}
		note('S4 boot', await start(allow));
		note('changed declaration: list', await listed('rprobe'));
		note('changed declaration: request', await request('http://127.0.0.1:18999/up/x'));
		note('changed declaration: timer calls in 7s', await callsIn(7000));
		note('changed declaration: enable without digest', await enable('rprobe', false));
		note('changed declaration: enable with digest', await enable('rprobe'));
		note('changed declaration: request after approval', await request('http://127.0.0.1:18999/up/x'));
		note('enable spininit', await enable('spininit'));
	});
	await step('S5', async () => {
		note('R-03 boot with an enabled plugin whose init never returns', await start(plain));
		await sleep(15_000);
		note('R-07 spininit after 15s', await listed('spininit'));
	});
	await step('S6', async () => {
		note('S6 boot', await start(plain));
		await disable('spininit');
		await api('rprobe/run', { op: 'me' });
		await stop();
		let poisoned = 0;
		const walk = dir => {
			if (!existsSync(dir)) return;
			for (const entry of readdirSync(dir, { withFileTypes: true })) {
				const file = path.join(dir, entry.name);
				if (entry.isDirectory()) walk(file);
				else if (entry.name === 'component.js') { writeFileSync(file, 'export async function instantiate() { await new Promise(r => setTimeout(r, 1e9)); }'); poisoned++; }
			}
		};
		walk(cacheDir);
		walk(`${plugins}/rprobe/.cache`);
		note('R-03 boot with a plugin whose preparation never ends', { poisoned, ...await start(plain, { MISSKEY_PLUGIN_PREPARE_TIMEOUT_MS: '5000' }) });
		await sleep(12_000);
		note('R-03 rprobe after 12s', await listed('rprobe'));
	});
	await step('S7', async () => {
		note('R-01 boot with a cache place that cannot be written', await start(plain, { MISSKEY_PLUGIN_CACHE_DIR: '/dev/null/cache' }));
		await sleep(5000);
		note('R-01 rprobe with that cache place', await listed('rprobe'));
	});
} finally {
	await stop();
	upstream.closeAllConnections(); upstream.close();
	proxy.closeAllConnections(); proxy.close();
}
