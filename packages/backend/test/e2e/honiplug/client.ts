/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * What browsers get of an approved plugin, on a running server: `/plugin-assets` and `pluginClients` of the
 * public meta and document. Run with HONIPLUG_PLUGINS_DIR naming an empty directory, which this fills,
 * PROBE_PLUGIN_DIR naming the built `probe` plugin and HONIPLUG_ALLOW_CLIENT_CODE=1.
 */
process.env.NODE_ENV = 'test';

import * as assert from 'assert';
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, test } from 'vitest';
import { connectStream, initTestDb, relativeFetch, role, sendEnvResetRequest, signup } from '../../utils.js';
import { approvePlugin, call, listedPlugin, restartWithPluginStates, updatePlugin } from '../../resources/honiplug/api.js';
import { install, installProbeWithScreen } from '../../resources/honiplug/package.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

const sha256 = (value: Buffer) => createHash('sha256').update(value).digest('hex');
const HOSTILE_ICON = '</script><script>alert(1)</script>';
const HOSTILE_PAGE = '/</script><!--';

const LOAD = { signedIn: 'shown', signedOut: 'never' };
const NAVIGATION = { before: 'games', policies: ['canSee'] };
const WIDGETS = [{ name: 'w', page: '/loaded', policies: ['canSee'] }];
const TIMELINE_BUTTON = { policies: ['canSee'] };
const flag = { type: 'boolean', default: true, aggregate: 'any' };

describe('HoniPlug: what browsers get of a plugin', () => {
	const root = process.env.HONIPLUG_PLUGINS_DIR!;
	let admin: any;
	let user: any;
	let db: Awaited<ReturnType<typeof initTestDb>>;

	beforeAll(async () => {
		assert.deepStrictEqual(fs.readdirSync(root), [], 'give an empty directory');
		assert.strictEqual(process.env.HONIPLUG_ALLOW_CLIENT_CODE, '1', 'run with the switch open');

		install(root, 'screen-only');
		install(root, 'restarted');
		install(root, 'loaded', (_, manifest) => {
			manifest.policies = { canSee: flag };
			manifest.client.load = LOAD;
			manifest.client.pages = [{ path: '/loaded', navigation: NAVIGATION }];
			manifest.client.widgets = WIDGETS;
		});

		// A button in the header of the timeline, and no navigation item
		install(root, 'buttoned', (_, manifest) => {
			manifest.policies = { canSee: flag };
			manifest.client.timelineButton = TIMELINE_BUTTON;
			manifest.client.pages = [];
			manifest.client.uses = ['timelineButton'];
		});

		install(root, 'markup', (_, manifest) => {
			manifest.icon = HOSTILE_ICON;
			manifest.client.pages = [{ path: HOSTILE_PAGE }];
		});

		installProbeWithScreen(root);

		await sendEnvResetRequest();
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'client_user' });
		db = await initTestDb(true);
	}, 1000 * 60 * 2);

	const restart = async () => {
		await restartWithPluginStates(db);
		admin = await signup({ username: 'root' });
		user = await signup({ username: 'client_user' });
	};

	const listed = (name: string) => listedPlugin(admin, name);
	const update = async (name: string, params: Record<string, unknown>) => (await updatePlugin(admin, name, params)).status;
	const approve = async (name: string) => (await approvePlugin(admin, name)).status;

	/** As a visitor: without a token */
	const meta = async () => (await call('meta', { detail: true })).body;
	const boot = async (id: string) => (await meta()).pluginClients?.find((entry: any) => entry.id === id);

	const document = async () => {
		const res = await relativeFetch('/', { headers: { accept: 'text/html' } });
		assert.strictEqual(res.status, 200);
		const html = await res.text();
		const embedded = /<script type="application\/json" id="misskey_meta"[^>]*>(.*?)<\/script>/s.exec(html)![1];
		return { html, meta: JSON.parse(embedded) };
	};

	const asset = async (id: string, digest: string, name: string) => {
		const res = await relativeFetch(`/plugin-assets/${id}/${digest}/${name}`);
		return { status: res.status, headers: res.headers, body: Buffer.from(await res.arrayBuffer()) };
	};

	const answers = async (id: string, digest: string) => [
		(await asset(id, digest, 'client/index.js')).status,
		(await asset(id, digest, 'locale/fr-FR.json')).status,
	];

	/** The digest the admin would approve now, before any revocation was counted */
	const digestOf = async (id: string): Promise<string> => (await db.query('SELECT "approvedDigest" FROM "plugin_state" WHERE "name" = $1', [id]))[0].approvedDigest;

	let digest: string;

	test('before an approval nothing is sent or named', async () => {
		digest = (await listed('screen-only')).declarationDigest;
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 404]);
		assert.strictEqual('pluginClients' in await meta(), false);
		const page = await document();
		assert.strictEqual('pluginClients' in page.meta, false);
		assert.ok(!page.html.includes('alert(1)'));
	});

	test('approved: the listed bytes, the words, and an entry in the meta and document of a visitor', async () => {
		assert.strictEqual(await approve('screen-only'), 204);
		assert.strictEqual(await digestOf('screen-only'), digest);

		const [file] = (await listed('screen-only')).client.files;
		const res = await asset('screen-only', digest, file.name);
		assert.strictEqual(res.status, 200);
		assert.strictEqual(sha256(res.body), file.sha256);
		assert.strictEqual(res.headers.get('cache-control'), 'private, max-age=31536000, immutable');
		assert.strictEqual(res.headers.get('content-type'), 'text/javascript; charset=utf-8');

		const words = await asset('screen-only', digest, 'locale/fr-FR.json');
		assert.deepStrictEqual(JSON.parse(words.body.toString()), { _manifest: { title: 'Screen only', description: 'A test plugin with only a screen' }, greeting: 'Hello' });

		const entry = {
			id: 'screen-only',
			version: '1.0.0',
			digest,
			state: 'on',
			icon: 'ti ti-star',
			apiVersion: 1,
			entry: 'client/index.js',
			pages: [{ path: '/screen-only' }],
			uses: ['page', 'navigation'],
			coreApi: ['i'],
		};
		assert.deepStrictEqual((await meta()).pluginClients, [entry]);
		assert.deepStrictEqual((await document()).meta.pluginClients, [entry]);

		assert.ok((await meta()).plugins.includes('screen-only'));
		assert.deepStrictEqual((await listed('screen-only')).problems, []);
	});

	test('a plugin with a component and a screen: its API and its files', async () => {
		assert.strictEqual(await approve('probe'), 204);
		assert.deepStrictEqual((await call('probe/run', { op: 'greeting' }, user)).body, { ok: true, value: 'hello' });
		// The body too: without the route, the client's page would answer this URL with 200
		assert.strictEqual((await asset('probe', await digestOf('probe'), 'client/index.js')).body.toString(), 'export function launch() {}\n');
		assert.strictEqual((await boot('probe')).state, 'on');
	});

	test('a request for the script of a service worker gets nothing', async () => {
		const url = `/plugin-assets/screen-only/${digest}/client/index.js`;
		assert.strictEqual((await relativeFetch(url, { headers: { 'service-worker': 'script' } })).status, 404);
		const res = await relativeFetch(url);
		assert.deepStrictEqual([res.status, res.headers.get('service-worker-allowed')], [200, null]);
	});

	test('turned off: off, no code, still the words; revoked: nothing; approved again: the same URL', async () => {
		assert.strictEqual(await update('screen-only', { enabled: false }), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 200]);
		assert.strictEqual((await boot('screen-only')).state, 'off');
		assert.strictEqual(await update('screen-only', { revoke: true }), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [404, 404]);
		assert.strictEqual(await boot('screen-only'), undefined);
		assert.strictEqual(await approve('screen-only'), 204);
		assert.deepStrictEqual(await answers('screen-only', digest), [200, 200]);
		assert.strictEqual((await boot('screen-only')).state, 'on');
	});

	test('an icon or a page path cannot end the script element of the document', async () => {
		assert.strictEqual(await approve('markup'), 204);
		const page = await document();
		assert.ok(!page.html.includes(HOSTILE_ICON));
		assert.ok(!page.html.includes('<script>alert(1)'));
		assert.ok(!page.html.includes(HOSTILE_PAGE));
		const entry = page.meta.pluginClients.find((found: any) => found.id === 'markup');
		assert.strictEqual(entry.icon, HOSTILE_ICON);
		assert.deepStrictEqual(entry.pages, [{ path: HOSTILE_PAGE }]);
	});

	test('after a restart with a changed file neither the old nor the new digest is served', async () => {
		// Never revoked, so that the digest of the list is the one of the URL
		const before = (await listed('restarted')).declarationDigest;
		assert.strictEqual(await approve('restarted'), 204);
		assert.deepStrictEqual(await answers('restarted', before), [200, 200]);

		const changed = join(root, 'restarted/client/index.js');
		fs.writeFileSync(changed, fs.readFileSync(changed, 'utf8').replace('launch', 'lounch'));
		assert.ok(!(await asset('restarted', before, 'client/index.js')).body.includes('lounch'), 'still the approved bytes');

		await restart();
		const plugin = await listed('restarted');
		assert.strictEqual(plugin.approval.status, 'changed');
		assert.notStrictEqual(plugin.declarationDigest, before);
		assert.deepStrictEqual(await answers('restarted', before), [404, 404]);
		assert.deepStrictEqual(await answers('restarted', plugin.declarationDigest), [404, 404]);
		assert.strictEqual(await boot('restarted'), undefined);

		assert.strictEqual(await approve('restarted'), 204);
		assert.deepStrictEqual(await answers('restarted', plugin.declarationDigest), [200, 200]);
		assert.deepStrictEqual(await answers('restarted', before), [404, 404]);
		assert.deepStrictEqual((await asset('restarted', plugin.declarationDigest, 'client/index.js')).body, fs.readFileSync(changed));
	}, 1000 * 60 * 2);

	test('when to load, the navigation item and the widgets are told as declared, before any code runs', async () => {
		assert.strictEqual(await approve('loaded'), 204);
		const entry = await boot('loaded');
		assert.deepStrictEqual(
			[entry.load, entry.pages, entry.widgets, 'order' in entry],
			[LOAD, [{ path: '/loaded', navigation: NAVIGATION }], WIDGETS, false]);
		const plugin = await listed('loaded');
		assert.deepStrictEqual(
			[plugin.client.load, plugin.client.pages, plugin.client.widgets, plugin.declaration.manifest.client.load],
			[LOAD, [{ path: '/loaded', navigation: NAVIGATION }], WIDGETS, LOAD]);
		// A plugin without the fields is told of without them (`restarted` is the sample as it is)
		assert.deepStrictEqual(Object.keys(await boot('restarted')), ['id', 'version', 'digest', 'state', 'icon', 'apiVersion', 'entry', 'pages', 'uses', 'coreApi']);
		assert.deepStrictEqual((await boot('restarted')).pages, [{ path: '/screen-only' }]);
	});

	test('a timeline button is told as declared, and is put in order with the navigation items', async () => {
		assert.strictEqual(await approve('buttoned'), 204);
		assert.deepStrictEqual((await boot('buttoned')).timelineButton, TIMELINE_BUTTON);
		assert.deepStrictEqual((await listed('buttoned')).client.timelineButton, TIMELINE_BUTTON);
		const { orderDigest } = await listed('buttoned');
		// Without the plugin that has only a button, the order is not of every one
		assert.strictEqual((await call('admin/plugins/reorder', { ids: ['loaded'], orderDigest }, admin)).status, 400);
		assert.strictEqual((await call('admin/plugins/reorder', { ids: ['buttoned', 'loaded'], orderDigest }, admin)).status, 204);
		assert.deepStrictEqual([(await boot('buttoned')).order, (await boot('loaded')).order], [0, 1]);
	});

	/** Two other connections, a signed-in one and a visitor, and when each was told that which plugin is off */
	const listen = async () => {
		const heard: { who: string; id: string; at: number }[] = [];

		const sockets = await Promise.all(([['user', user, 'main'], ['visitor', null, 'localTimeline']] as const).map(async ([who, as, channel]) => {
			const socket = await connectStream(as, channel, () => {});
			socket.on('message', data => {
				const message = JSON.parse(data.toString());
				if (message.type === 'pluginDisabled') heard.push({ who, id: message.body.id, at: performance.now() });
			});
			return socket;
		}));

		return {
			/** What arrived since the last call, after waiting for what is on its way */
			taken: async () => {
				await new Promise(resolve => setTimeout(resolve, 500));
				return heard.splice(0).map(({ who, id }) => `${who}:${id}`).sort();
			},
			heard,
			close: () => sockets.forEach(socket => socket.close()),
		};
	};

	const ONCE = ['user:screen-only', 'visitor:screen-only'];

	test('turning off or revoking tells every connection once, and only what turned the switch off', async () => {
		assert.strictEqual(await approve('screen-only'), 204);
		const connections = await listen();
		try {
			assert.strictEqual(await update('screen-only', { enabled: false }), 204);
			assert.deepStrictEqual(await connections.taken(), ONCE);
			// Off already
			assert.strictEqual(await update('screen-only', { enabled: false }), 204);
			assert.strictEqual(await update('screen-only', { revoke: true }), 204);
			assert.deepStrictEqual(await connections.taken(), []);

			assert.strictEqual(await approve('screen-only'), 204);
			// Refused: nothing was written
			assert.strictEqual(await update('screen-only', { enabled: false, declarationDigest: 'stale' }), 400);
			assert.strictEqual(await update('screen-only', { enabled: false, configDigest: 'stale' }), 400);
			assert.deepStrictEqual(await connections.taken(), []);

			// Of requests at once, the one that turned it off tells
			assert.deepStrictEqual(await Promise.all([1, 2, 3].map(() => update('screen-only', { enabled: false }))), [204, 204, 204]);
			assert.deepStrictEqual(await connections.taken(), ONCE);

			assert.strictEqual(await approve('screen-only'), 204);
			assert.strictEqual(await update('screen-only', { revoke: true, enabled: false }), 204);
			const answered = performance.now();
			// Told as soon as it is written, and not after the wait before the answer
			assert.ok(connections.heard.length === 2 && connections.heard.every(message => answered - message.at > 1000), JSON.stringify(connections.heard.map(message => answered - message.at)));
			assert.deepStrictEqual(await connections.taken(), ONCE);

			assert.strictEqual(await approve('screen-only'), 204);
			assert.deepStrictEqual(await Promise.all([1, 2].map(() => update('screen-only', { revoke: true }))), [204, 204]);
			assert.deepStrictEqual(await connections.taken(), ONCE);
		} finally {
			connections.close();
		}
	}, 1000 * 60);

	test('a change of roles or of the default policies tells the screens to read again, with nothing of what changed', async () => {
		assert.strictEqual(await approve('loaded'), 204);
		const other = await signup({ username: 'client_other' });

		const heard: string[] = [];
		const sockets = await Promise.all(([['user', user], ['other', other]] as const).map(async ([who, as]) => {
			const socket = await connectStream(as, 'main', () => {});
			socket.on('message', data => {
				const message = JSON.parse(data.toString());
				if (message.type === 'pluginPermissionsChanged') heard.push(`${who}:everyone:${JSON.stringify(message.body)}`);
				if (message.type === 'channel' && message.body.type === 'pluginPermissionsChanged') heard.push(`${who}:own:${JSON.stringify(message.body.body)}`);
			});
			return socket;
		}));

		const taken = async () => {
			await new Promise(resolve => setTimeout(resolve, 500));
			return heard.splice(0).sort();
		};

		const canSee = async (who: any) => (await call('i', {}, who)).body.policies['loaded:canSee'];
		const ok = async (path: string, params: Record<string, unknown>) => {
			const res = await call(path, params, admin);
			assert.ok(res.status < 300, `${path}: ${JSON.stringify(res.body)}`);
			return res.body;
		};

		const EVERYONE = ['other:everyone:{}', 'user:everyone:{}'];

		try {
			assert.deepStrictEqual([await canSee(user), await canSee(other)], [true, true]);
			await ok('admin/roles/update-default-policies', { policies: { 'loaded:canSee': false } });
			assert.deepStrictEqual(await taken(), EVERYONE);
			assert.deepStrictEqual([await canSee(user), await canSee(other)], [false, false]);

			const created = await role(admin, { name: 'seers' }, { 'loaded:canSee': { useDefault: false, priority: 0, value: true } });
			assert.deepStrictEqual(await taken(), EVERYONE);
			await ok('admin/roles/assign', { userId: user.id, roleId: created.id });
			assert.deepStrictEqual(await taken(), ['user:own:null']);
			assert.deepStrictEqual([await canSee(user), await canSee(other)], [true, false]);
			await ok('admin/roles/unassign', { userId: user.id, roleId: created.id });
			assert.deepStrictEqual(await taken(), ['user:own:null']);
			assert.strictEqual(await canSee(user), false);

			await ok('admin/roles/update', { roleId: created.id, name: 'watchers' });
			assert.deepStrictEqual(await taken(), EVERYONE);
			await ok('admin/roles/delete', { roleId: created.id });
			assert.deepStrictEqual(await taken(), EVERYONE);
		} finally {
			sockets.forEach(socket => socket.close());
			await call('admin/roles/update-default-policies', { policies: {} }, admin);
		}
	}, 1000 * 60);
});
