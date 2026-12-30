/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 起動と片付けの全体（src/honiplug の launch.ts と host.ts）を、サーバーの一覧と束の中身を偽物にして確かめる

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { createApp, h } from 'vue';
import type { Component } from 'vue';
import locales from 'i18n';

const DIGEST = 'a'.repeat(64);

const fakes = vi.hoisted(() => ({
	/** `meta` の答え。順に使い、尽きたら最後の物 */
	answers: [] as ((signal?: AbortSignal) => Promise<unknown>)[],
	asked: 0,
	me: null as null | Record<string, unknown>,
	/** 本体の経路の表。起動のたびに空にする（プラグインが足した経路が残ると、次の起動で本体のページに見える） */
	routes: [] as unknown[],
	/** 束の launch の中身 */
	launch: (_id: string, _host: any) => {},
	launched: [] as string[],
}));

vi.mock('@/i.js', async (importOriginal) => ({
	...await importOriginal<typeof import('@/i.js')>(),
	get $i() { return fakes.me; },
}));
vi.mock('@/utility/misskey-api.js', () => ({
	misskeyApi: async (endpoint: string, _data: unknown, _token: unknown, signal?: AbortSignal) => {
		if (endpoint !== 'meta') return {};
		const answer = fakes.answers[Math.min(fakes.asked, fakes.answers.length - 1)];
		fakes.asked++;
		return answer(signal);
	},
}));
// 単体の共通の用意の偽の設定には、ウィジェットの並びが無い
vi.mock('@/preferences.js', () => ({ prefer: { s: { widgets: [], animation: true, pollingInterval: 2, squareAvatars: false }, r: {} } }));
vi.mock('@/stream.js', () => ({ useStream: () => ({ state: 'initializing', on: () => {}, useChannel: () => ({ on: () => {}, dispose: () => {} }) }) }));
// 本体の経路の表は、読み込むと本体の画面の全部を引き込むので、空にする
vi.mock('@/router.definition.js', () => ({ ROUTE_DEF: fakes.routes, page: () => ({ render: () => null }) }));
vi.mock('@/router.js', () => ({ mainRouter: { resolve: () => null, getCurrentFullPath: () => '/', init: () => {}, useListener: () => {} }, useRouter: () => ({}) }));
// 束の中身。URL は一覧の id・digest・entry から決まる
vi.mock('/plugin-assets/mine/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/client/main.js', () => ({ launch: (host: unknown) => { fakes.launched.push('mine'); fakes.launch('mine', host); } }));
vi.mock('/plugin-assets/other/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/client/main.js', () => ({ launch: (host: unknown) => { fakes.launched.push('other'); fakes.launch('other', host); } }));

const listed = (id: string, load: Record<string, string> = { signedIn: 'shown' }) => ({
	id, digest: DIGEST, state: 'on', apiVersion: 1, entry: 'client/main.js', load,
	pages: [{ path: `/${id}`, navigation: {} }],
	widgets: [{ name: 'box', page: `/${id}` }],
	timelineButton: {},
});

const answerWith = (...clients: unknown[]) => async () => ({ pluginClients: clients });
const fail = async () => { throw new Error('unreachable'); };
/** 6 秒かかる答え。打ち切られたら断る */
const slow = (...clients: unknown[]) => (signal?: AbortSignal) => new Promise<unknown>((resolve, reject) => {
	window.setTimeout(() => resolve({ pluginClients: clients }), 6_000);
	signal?.addEventListener('abort', () => reject(new Error('aborted')));
});

/** 起動の 1 回分。module の状態は起動ごとなので、読み直す */
async function boot(embedded: unknown[]) {
	vi.resetModules();
	const { updateI18n } = await import('@/i18n.js');
	updateI18n(locales['en-US']);
	const meta = window.document.createElement('script');
	meta.id = 'misskey_meta';
	meta.type = 'application/json';
	meta.textContent = JSON.stringify({ pluginClients: embedded });
	window.document.body.append(meta);

	const honiplug = await import('@/honiplug/launch.js');
	honiplug.prepareHoniPlug();
	const app = createApp({});
	const launching = honiplug.launchHoniPlug(app);
	await vi.advanceTimersByTimeAsync(1_000);
	await launching;

	return { honiplug, app };
}

/** 画面を開いた後。読み込み（動的な import）が済むまで、時計を少しずつ進める */
async function passed(ms: number) {
	await vi.advanceTimersByTimeAsync(ms);
	await vi.dynamicImportSettled();
	await vi.advanceTimersByTimeAsync(0);
}

beforeEach(() => {
	vi.useFakeTimers();
	fakes.answers = [];
	fakes.asked = 0;
	fakes.me = { id: 'me', username: 'me', name: 'Me', avatarUrl: null, isAdmin: false, isModerator: false, policies: {} };
	fakes.launch = () => {};
	fakes.launched = [];
	fakes.routes.length = 0;
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	window.document.body.innerHTML = '';
});

describe('起動してよい一覧が取れない', () => {
	test('1 回失敗したら、2 秒後に取り直して、1 回だけ起こす', async () => {
		fakes.answers = [fail, answerWith(listed('mine'))];
		const { honiplug } = await boot([listed('mine')]);
		honiplug.launchShownHoniPlug();
		expect(fakes.launched).toStrictEqual([]);

		await passed(2_000);
		await passed(120_000);

		expect(fakes.launched).toStrictEqual(['mine']);
		expect(fakes.asked).toBe(2);
	});

	test('起動の時に読む物も、画面を待たせずに、取れてから起こす', async () => {
		fakes.answers = [fail, answerWith(listed('mine', { signedIn: 'start' }))];

		await boot([listed('mine', { signedIn: 'start' })]);
		expect(fakes.launched).toStrictEqual([]);
		await passed(2_000);

		expect(fakes.launched).toStrictEqual(['mine']);
	});

	test('6 秒かかる答えは 5 秒で打ち切り、取り直して起こす', async () => {
		fakes.answers = [slow(listed('mine')), answerWith(listed('mine'))];
		const { honiplug } = await boot([listed('mine')]);
		honiplug.launchShownHoniPlug();

		await passed(4_000);
		expect(fakes.asked).toBe(1);
		await passed(2_000);

		expect(fakes.launched).toStrictEqual(['mine']);
	});

	test('取れない間は、間を倍にして（長くて 1 分）取り直す。起こさない', async () => {
		fakes.answers = [fail];
		const { honiplug } = await boot([listed('mine')]);
		honiplug.launchShownHoniPlug();
		await vi.advanceTimersByTimeAsync(0);
		const calls: number[] = [];

		// 1 回目の失敗は起動の初め（boot の中で 1 秒進んでいる）
		for (const ms of [1_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000]) {
			await vi.advanceTimersByTimeAsync(ms);
			calls.push(fakes.asked);
		}

		expect(calls).toStrictEqual([2, 3, 4, 5, 6, 7, 8]);
		expect(fakes.launched).toStrictEqual([]);
	});

	test('開いた時にだけ読む物（未ログインの画面）しか無ければ、取り直さない', async () => {
		fakes.me = null;
		fakes.answers = [fail];
		await boot([listed('mine', { signedIn: 'shown', signedOut: 'opened' })]);

		await passed(600_000);

		expect(fakes.asked).toBe(1);
		expect(fakes.launched).toStrictEqual([]);
	});
});

/** プラグインの code が足せる物を、全部足す。返るのは、後から足し直す関数 */
function addEverything(app: ReturnType<typeof createApp>) {
	const hosts = new Map<string, any>();

	const add = (id: string, host: any) => {
		host.settings({ mount: () => () => {} });
		host.noteMenu(() => [{ text: `menu-${id}`, action: () => {} }]);
		host.navigation({ path: `/${id}`, title: `nav-${id}` });
		host.persistent({
			mount: (container: Element) => {
				container.append(`surface-${id}`);
				return () => {};
			},
		}).show(true);
		host.place('avatar', { wants: () => true, mount: (container: Element) => { container.append(`place-${id}`); return () => {}; } });
		host.widget({ name: 'box', title: `widget-${id}`, mount: () => () => {} });
		host.timelineButton({ title: `window-${id}`, mount: () => () => {} });
		host.page({ path: `/${id}`, title: `page-${id}`, mount: () => () => {} });
	};

	fakes.launch = (id, host) => {
		hosts.set(id, host);
		add(id, host);
	};

	return { again: (id: string) => add(id, hosts.get(id)), app };
}

/** いま出ている物 */
async function shown() {
	const { pluginSettings } = await import('@/honiplug/host/settings.js');
	const { noteMenuItems } = await import('@/honiplug/host/note-menu.js');
	const { navbarItemDef } = await import('@/navbar.js');
	const { pluginWidgetNames, pluginWidgetTitle } = await import('@/honiplug/host/widget.js');
	const { pluginTimelineTabs } = await import('@/honiplug/host/timeline-button.js');
	const { HoniPlugPlace } = await import('@/honiplug/host/place.js');

	const placed = render(h(HoniPlugPlace, { name: 'avatar', pointed: { id: 'someone' } as never }));
	const text = `${placed.container.textContent ?? ''}`;
	placed.unmount();
	return {
		settings: pluginSettings.value.map(x => x.id),
		noteMenu: noteMenuItems({} as never, Promise.resolve()).map(x => (x as { text: string; }).text),
		navigation: Object.keys(navbarItemDef).filter(x => x.startsWith('honiplug:')).sort(),
		surfaces: [...window.document.body.textContent!.matchAll(/surface-\w+/g)].map(x => x[0]),
		places: [...text.matchAll(/place-[a-z]+/g)].map(x => x[0]),
		widgets: pluginWidgetNames.value.map(name => `${name}=${pluginWidgetTitle(name)}`).sort(),
		timeline: pluginTimelineTabs.value.map(x => x.title).sort(),
	};
}

const both = () => [listed('mine'), listed('other')];
const otherAlone = {
	settings: ['other'],
	noteMenu: ['menu-other'],
	navigation: ['honiplug:other:/other'],
	surfaces: ['surface-other'],
	places: ['place-other'],
	widgets: ['honiplug:other:box=widget-other'],
	timeline: ['other'],
};

async function launchBoth() {
	fakes.answers = [answerWith(...both())];
	const booted = await boot(both());
	const added = addEverything(booted.app);
	booted.honiplug.launchShownHoniPlug();
	await passed(0);
	await passed(1_000);
	return { ...booted, ...added };
}

describe('足した物を外す', () => {
	test('無効にしたら、そのプラグインが足した物は全部消える。ほかのプラグインの物は残る', async () => {
		await launchBoth();
		expect((await shown()).settings).toStrictEqual(['mine', 'other']);
		const { endPlugin } = await import('@/honiplug/lifetime.js');

		endPlugin('mine', 'disabled');
		await passed(0);

		expect(await shown()).toStrictEqual(otherAlone);
	});

	test('無効にした後に、動いていた code が足しても、出ない', async () => {
		const { again } = await launchBoth();
		const { endPlugin } = await import('@/honiplug/lifetime.js');
		endPlugin('mine', 'disabled');
		await passed(0);

		again('mine');

		expect(await shown()).toStrictEqual(otherAlone);
	});

	test('起こすのに失敗したら、code が足した物は全部消え、宣言の枠（読み込めない知らせへの入口）は残る', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		fakes.answers = [answerWith(...both())];
		const { honiplug, app } = await boot(both());
		addEverything(app);
		const add = fakes.launch;
		fakes.launch = (id, host) => {
			add(id, host);
			if (id === 'mine') throw new Error('broken');
		};

		honiplug.launchShownHoniPlug();
		await passed(0);
		await passed(1_000);

		expect(fakes.launched).toStrictEqual(['mine', 'other']);
		expect(await shown()).toStrictEqual({
			...otherAlone,
			navigation: ['honiplug:mine:/mine', 'honiplug:other:/other'],
			widgets: ['honiplug:mine:box=mine', 'honiplug:other:box=widget-other'],
			timeline: ['mine', 'other'],
		});
	});

	test('code がウィジェットとタイムラインのボタンを隠してから失敗しても、宣言の枠とボタンは出る', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		fakes.answers = [answerWith(listed('mine'))];
		const { honiplug } = await boot([listed('mine')]);
		fakes.launch = (_, host) => {
			host.widget({ name: 'box', title: 'widget-mine', mount: () => () => {} }).show(false);
			host.timelineButton({ title: 'window-mine', mount: () => () => {} }).show(false);
			throw new Error('broken');
		};

		honiplug.launchShownHoniPlug();
		await passed(0);
		await passed(1_000);

		const { widgets, timeline } = await shown();
		expect(widgets).toStrictEqual(['honiplug:mine:box=mine']);
		expect(timeline).toStrictEqual(['mine']);
	});

	test('起こすのに失敗したら、watchDisabled の相手を呼び、置き場所の購読をやめる（どちらも 1 回）', async () => {
		vi.spyOn(console, 'error').mockImplementation(() => {});
		fakes.answers = [answerWith(listed('mine'))];
		const { honiplug } = await boot([listed('mine')]);
		const turnedOff = vi.fn();
		const unsubscribe = vi.fn();
		fakes.launch = (_, host) => {
			host.watchDisabled(turnedOff);
			host.place('avatar', { wants: () => true, mount: () => () => {}, subscribe: () => unsubscribe });
			throw new Error('broken');
		};

		honiplug.launchShownHoniPlug();
		await passed(0);
		await passed(1_000);

		expect(turnedOff).toHaveBeenCalledTimes(1);
		expect(unsubscribe).toHaveBeenCalledTimes(1);
	});
});

describe('開いた時に読むプラグイン', () => {
	test('ページとウィジェットを同時に開いても、一覧の要求は 1 回だけ増えて、code は 1 回だけ起こす', async () => {
		const onDemand = listed('mine', { signedIn: 'opened' });
		fakes.answers = [answerWith(onDemand)];
		const { app } = await boot([onDemand]);
		const page = (fakes.routes[0] as { component: Component; }).component;
		const widget = app.component('widget-honiplug:mine:box')!;
		expect(fakes.asked).toBe(1);

		render(h(page));
		render(h(widget));
		cleanup();
		await passed(0);
		await passed(1_000);

		expect(fakes.asked).toBe(2);
		expect(fakes.launched).toStrictEqual(['mine']);
	});
});
