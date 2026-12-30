/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { shallowRef } from 'vue';
import type { App } from 'vue';
import type { PluginClient } from '@/honiplug/client-list.js';
import type { Declarations } from '@/honiplug/declarations.js';
import type { Prepared } from '@/honiplug/prepare.js';
import type { Slot } from '@/honiplug/routes.js';
import { assetUrl, fetchList, fetchListUntilAnswered, isUsable, loadTimeOf } from '@/honiplug/client-list.js';
import { createDeclarations } from '@/honiplug/declarations.js';
import { createHost, loadLent } from '@/honiplug/host.js';
import { registerMissingWidgets } from '@/honiplug/host/widget.js';
import { endPlugin, isPluginStopped, onPluginStopped } from '@/honiplug/lifetime.js';
import { expire, outcomeOf, settle } from '@/honiplug/outcome.js';
import { createWordsReader, LAUNCH_DEADLINE_MS, preparePlugins } from '@/honiplug/prepare.js';
import { claimRoutes } from '@/honiplug/routes.js';
import { watchServerForDisabled } from '@/honiplug/server-watch.js';
import { pluginTitle } from '@/honiplug/texts.js';
import { $i } from '@/i.js';
import { prefer } from '@/preferences.js';
import { suggestReload } from '@/utility/reload-suggest.js';

// honiplug のプラグイン（管理者が承認した物）を、この画面で起こす。@/plugin.ts は、利用者が入れる AiScript のプラグインで、別の物
//
// どこに何が在るか
//   host/<名前>.ts: プラグインに渡す host.<名前> の中身。本体の部品（components/ など）が読むのは、ここと achievements.ts、permissions.ts
//   host.ts: 宣言と照らして host/ を呼ぶ、プラグインごとの host
//   prepare.ts、declarations.ts、routes.ts: 先に取っておく物、code を読む前に宣言だけで出す物、ページの経路
//   outcome.ts、lifetime.ts、server-watch.ts: 起こした結果、終わる時に戻す物、切られた知らせ
//
// サーバーが承認して有効にしたプラグインの一覧（meta の pluginClients）で起こす
// 起こすかを決めてよいのは、この起動で取り直した meta の応答だけ。保存してある instance は読まない（本体の fetchInstance は、なくなった欄を消さないので、取り消したプラグインが残る）
// 文書に埋まった一覧は、取り直すかどうか、先に取っておく file、取り直しの返事の前に置くページを決めるのにだけ使う（code は動かさない）
// 経路はサーバーの pages にあるものだけを、一覧の順に、起こす前に登録する。どのプラグインが何をするのかは、ホストは知らない
// いつ code を読むかは、宣言の client.load（ログイン中と未ログインで別）。書かなければ start
//   start: 起動の時。画面を開くのは、プラグインを少しだけ待った後。間に合わなかった物は、開いた画面に、後から出る
//   shown: 画面を開いた後。画面は待たない
//   opened: そのページかウィジェットが、初めて描かれた時。一覧を取り直してから起こす
//   never: 読まない（未ログインだけ）
// 一覧が取れなければ、start と shown の物は、間を空けて取り直してから起こす（画面は待たせない）

/** この起動の状態 */
type Boot = {
	readonly app: App;
	readonly ready: Prepared;
	/** 開いた時に読む物を、読み始める */
	readonly openPlugin: (id: string) => void;
	readonly slots: Map<string, Slot>;
	readonly titleOf: (client: PluginClient) => () => string;
	/** いま画面が基にしている一覧。取り直しの答えが来たら、それに替える */
	listed: readonly PluginClient[];
	/** 起こしてよい物を決める、この起動で取り直した答え。取れなければ空 */
	allowed: readonly PluginClient[];
	/** 有効だった物と、起こした物。切られたら、この画面に案内を出す */
	readonly running: Set<string>;
	/** 起こしている（起きた）物 */
	readonly launches: Map<string, Promise<void>>;
	/** 開いた時に読んでいる物。読み終わるまで、続けて開いても同じ読み込みを待つ */
	readonly opening: Map<string, Promise<void>>;
	/** 宣言だけで出している物 */
	readonly declarations: Declarations;
	/** 束が読めなかった時の、1 回だけの取り直し */
	refetched: Promise<void> | null;
};

/** 本体の用意が済んでから、画面を開く前にプラグインを待つ時間 */
const SCREEN_WAIT_MS = 1_000;
/** 期限が来てから呼んだ起動が、決まるのを待つ時間 */
const SETTLE_AFTER_DEADLINE_MS = 500;

/** 設定のページが読む物。プラグインのないサーバーとセーフモードでは null */
let forSettings: Readonly<{
	iconOf: (id: string) => string | undefined;
	read: (id: string | null) => () => boolean;
}> | null = null;

let launchAfterScreen: (() => void) | null = null;

const sleep = (ms: number): Promise<void> => new Promise(resolve => window.setTimeout(resolve, ms));

function createBoot(app: App, ready: Prepared, openPlugin: (id: string) => void): Boot {
	const wordsNow = createWordsReader(ready);
	const slots = new Map<string, Slot>();

	const boot: Boot = {
		app, ready, openPlugin, slots,
		titleOf: client => () => pluginTitle(wordsNow(client), client.id),
		listed: ready.embedded,
		allowed: [],
		running: new Set(),
		launches: new Map(),
		opening: new Map(),
		declarations: createDeclarations({
			app, slots, wordsNow, openPlugin,
			loadIcons: ready.icons,
			listed: () => boot.listed,
			isLaunched: id => boot.launches.has(id),
		}),
		refetched: null,
	};

	return boot;
}

const isAllowed = (boot: Boot, client: PluginClient): boolean =>
	isUsable(client) && boot.allowed.some(x => x.id === client.id && x.digest === client.digest && isUsable(x));

function watchServer(boot: Boot): void {
	watchServerForDisabled(() => [...boot.running], async () => {
		const list = await fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS));
		return list == null ? null : new Set(list.filter(isUsable).map(x => x.id));
	});
}

async function runPlugin(boot: Boot, client: PluginClient, entry: string): Promise<void> {
	if (isPluginStopped(client.id)) return;

	const { ready } = boot;
	boot.running.add(client.id);
	// 読んでいる間に無効になった知らせも受けるよう、読み始める前に聞き始める
	watchServer(boot);

	try {
		const [, lent] = await Promise.all([ready.loadLibrary(), loadLent()]);

		const module = await import(/* @vite-ignore */ assetUrl(client, entry)).catch(async (err) => {
			// 読めないこと（404 を含む）は、取り消しの合図にしない。1回だけ取り直して、残りを起こすかはその応答で決める
			boot.refetched ??= fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS)).then(list => {
				boot.allowed = list ?? [];
				// 開いた時に読む物で、まだ読んでいないものは、開いた時に取り直す
				if (list == null) boot.listed.filter(x => loadTimeOf(x) !== 'opened' || boot.launches.has(x.id)).forEach(x => settle(x.id, 'failed'));
			});
			await boot.refetched;
			throw err;
		});
		const words = await ready.words(client);

		if (isAllowed(boot, client) && !isPluginStopped(client.id)) {
			await module.launch(createHost(boot.app, client, { slots: boot.slots, words, lent }));
			boot.declarations.dropUnused(client.id);
			settle(client.id, 'done');
		} else {
			settle(client.id, 'off');
		}
	} catch (err) {
		endPlugin(client.id, 'failed');
		// 取り消された（取り直した一覧に無い）ものは、無効のまま
		settle(client.id, isAllowed(boot, client) ? 'failed' : 'off');
		console.error('Failed to launch honiplug plugin:', client.id, err);
	}
}

/** 1 つのプラグインは、1 回だけ起こす。2 つ目の呼び出しは、同じ読み込みを待つ */
function launch(boot: Boot, client: PluginClient, entry: string): Promise<void> {
	let launching = boot.launches.get(client.id);
	if (launching == null) {
		launching = runPlugin(boot, client, entry);
		boot.launches.set(client.id, launching);
	}

	return launching;
}

/** 取り直した一覧（取れなければ null）に、画面を合わせる。経路と宣言は、起こす前に決め直す */
function adoptList(boot: Boot, fetched: PluginClient[] | null): void {
	boot.allowed = fetched ?? [];
	boot.listed = fetched ?? boot.ready.embedded;

	claimRoutes(boot.slots, boot.listed, boot.titleOf, boot.openPlugin);
	boot.declarations.show(boot.listed);

	for (const client of boot.listed.filter(isUsable)) boot.running.add(client.id);
	// 宣言だけで出している物が在れば、切られた知らせを聞く
	if ($i != null && boot.listed.some(isUsable)) watchServer(boot);
}

/** 起動の時に読む物を、一覧の順に起こす。起こさない物（切れている・読まない）は、ここで決める。期限（expired）を過ぎたら、待たない */
async function startListed(boot: Boot, expired: Promise<void>): Promise<void> {
	// 一覧の順に呼んで、順に待つ。期限を過ぎたら、残りは待たずに呼ぶ
	const settling: Promise<unknown>[] = [];

	for (const client of boot.listed) {
		if (!isAllowed(boot, client) || loadTimeOf(client) === 'never') {
			// 題が出てから、「有効になっていません」にする
			if (loadTimeOf(client) === 'start') settling.push(boot.ready.words(client).then(() => settle(client.id, 'off')));
			else settle(client.id, 'off');
		} else if (loadTimeOf(client) === 'start') {
			const launching = Promise.race([boot.ready.icons(), expired]).then(() => launch(boot, client, client.entry));
			settling.push(launching);
			await Promise.race([launching, expired]);
		}
	}

	await Promise.race([Promise.all(settling), expired.then(() => sleep(SETTLE_AFTER_DEADLINE_MS))]);
	for (const client of boot.listed) {
		if (loadTimeOf(client) === 'start') expire(client.id);
	}
}

/** 画面を開いた後に読む物を、一覧の順に起こす */
async function startShown(boot: Boot): Promise<void> {
	for (const client of boot.listed.filter(x => loadTimeOf(x) === 'shown')) {
		if (!isAllowed(boot, client)) continue;

		const launching = Promise.race([boot.ready.icons(), sleep(LAUNCH_DEADLINE_MS)]).then(() => launch(boot, client, client.entry));
		await Promise.race([launching, sleep(LAUNCH_DEADLINE_MS)]);
		expire(client.id);
	}
}

/** 一覧が取れない間に「読み込めない」にする物。開いた時に読む物は、開いた時に取り直す */
const waitingForList = (boot: Boot): readonly PluginClient[] => boot.listed.filter(x => loadTimeOf(x) !== 'opened');

/** 間を空けて一覧を取り直し、取れたら、画面を合わせ直して起こす。開いた時にだけ読む物しか無ければ、何もしない */
async function startAfterRetry(boot: Boot): Promise<void> {
	if (!boot.listed.some(x => isUsable(x) && (loadTimeOf(x) === 'start' || loadTimeOf(x) === 'shown'))) return;

	const list = await fetchListUntilAnswered();

	for (const client of waitingForList(boot)) {
		if (!boot.launches.has(client.id) && !isPluginStopped(client.id)) outcomeOf(client.id).value = 'pending';
	}

	adoptList(boot, list);
	await startListed(boot, sleep(LAUNCH_DEADLINE_MS));
}

/** 開いた時に読む。承認を確かめ直してから動かす */
function openOnDemand(boot: Boot, answered: Promise<unknown>, id: string): Promise<void> {
	let opening = boot.opening.get(id);
	if (opening != null) return opening;
	if (boot.launches.has(id) || isPluginStopped(id)) return Promise.resolve();

	let done = false;
	const run = (async () => {
		await answered;
		const fresh = await fetchList(AbortSignal.timeout(LAUNCH_DEADLINE_MS));
		const client = boot.listed.find(x => x.id === id);
		const found = fresh?.find(x => x.id === id);

		if (client == null || (fresh != null && (found == null || !isUsable(found)))) {
			settle(id, 'off');
		} else if (found == null || found.digest !== client.digest) {
			// 一覧が取れないか、画面を開いた後に中身が替わった。読み込み直せば直る
			settle(id, 'failed');
		} else {
			boot.allowed = fresh!;
			await Promise.race([boot.ready.icons(), sleep(LAUNCH_DEADLINE_MS)]);
			await launch(boot, client, client.entry);
		}
	})().then(() => { done = true; }).finally(() => { boot.opening.delete(id); });

	opening = Promise.race([run, sleep(LAUNCH_DEADLINE_MS)]).then(() => {
		if (!done) expire(id);
	});

	boot.opening.set(id, opening);
	return opening;
}

function handleStops(boot: Boot): void {
	onPluginStopped((id) => {
		outcomeOf(id).value = 'off';
		boot.declarations.dropStopped(id);

		// この画面で動いていないもの（前から切れている物）には、案内を出さない
		if (boot.running.has(id)) suggestReload();
	});
}

/** 返るのは、画面を開いた後に読むプラグインを起こす関数（画面を開いた後に呼ぶ） */
async function startPlugins(app: App): Promise<(() => void) | null> {
	const ready = preparePlugins();
	if (ready == null) return null;

	const expired = new Promise<void>(resolve => ready.deadline.signal.addEventListener('abort', () => resolve(), { once: true }));
	window.setTimeout(() => ready.deadline.abort(), LAUNCH_DEADLINE_MS);

	const boot = createBoot(app, ready, id => void openOnDemand(boot, answered, id));
	handleStops(boot);

	const fetchedRef = shallowRef(false);
	/** 1 回目の答えに、画面を合わせる */
	const answered = ready.fetched.then(fetched => {
		fetchedRef.value = true;
		adoptList(boot, fetched);
		return fetched;
	});

	forSettings = {
		iconOf: id => boot.listed.find(x => x.id === id)?.icon ?? undefined,
		read: (id) => {
			const wanted = (): PluginClient[] => boot.listed.filter(x => isUsable(x) && loadTimeOf(x) !== 'never' && (id === null || x.id === id));
			void answered.then(() => {
				for (const client of wanted()) if (loadTimeOf(client) === 'opened') boot.openPlugin(client.id);
			});

			return () => !fetchedRef.value || wanted().some(x => outcomeOf(x.id).value === 'pending');
		},
	};

	// 画面が開く前に、埋まった一覧で経路を取り、宣言だけで出す物を出す。直接開いたページは、決まるまで待ちの印になる
	claimRoutes(boot.slots, ready.embedded, boot.titleOf, boot.openPlugin);
	boot.declarations.show(ready.embedded);

	const failAll = (err: unknown): void => {
		console.error('Failed to launch honiplug plugins:', err);
		for (const client of boot.listed) settle(client.id, 'failed');
	};

	/** 画面を開く前に待つのは、1 回目の答えの分だけ */
	const starting = answered.then(async fetched => {
		if (fetched != null) await startListed(boot, expired);
		// 一覧が取れなかったのは、無効ではなく、読み込めなかった
		else for (const client of waitingForList(boot)) settle(client.id, 'failed');
	}).catch(failAll);

	/** 起こしてよい一覧が取れた */
	const listedByServer = answered.then(async fetched => {
		if (fetched == null) await startAfterRetry(boot);
	}).catch(failAll);

	if (ready.embedded.some(x => loadTimeOf(x) === 'start')) await Promise.race([starting, sleep(SCREEN_WAIT_MS)]);

	return () => {
		void listedByServer.then(() => startShown(boot)).catch(err => console.error('Failed to launch honiplug plugins after the screen:', err));
	};
}

/**
 * プラグインの起動のあいだは、つかまえ忘れた例外と Promise の失敗を記録するだけにする
 * （本体の loader/boot.js の見張りは、画面全体を「読み込みに失敗しました」にする）。終わったら戻す
 */
async function loggingUncaughtErrors(run: () => Promise<void>): Promise<void> {
	const { onerror, onunhandledrejection } = window;
	window.onerror = (event) => { console.error('Uncaught error while launching honiplug plugins:', event); };
	window.onunhandledrejection = (event) => { console.error('Unhandled rejection while launching honiplug plugins:', event.reason); };

	try {
		await run();
	} finally {
		window.onerror = onerror;
		window.onunhandledrejection = onunhandledrejection;
	}
}

async function launchAll(app: App): Promise<void> {
	// プラグインのまわりで何が起きても、画面は開く
	try {
		launchAfterScreen = await startPlugins(app);
	} catch (err) {
		console.error('Failed to launch honiplug plugins:', err);
	}

	// プラグインが足さなかった（置かれていない・無効・壊れている・セーフモード）のに、保存された並びに残っているウィジェットには、代わりの枠を用意する
	registerMissingWidgets(app, prefer.s.widgets.map(x => x.name));
}

/** 起動の初めに呼ぶ。一覧の取り直しと、プラグインの file の取得を、本体の用意と同時に始める（code は動かさない） */
export function prepareHoniPlug(): void {
	// プラグインのまわりで何が起きても、本体の起動は続ける
	try {
		if (preparePlugins()?.embedded.some(x => loadTimeOf(x) === 'start')) loadLent().catch(() => {});
	} catch (err) {
		console.error('Failed to prepare honiplug plugins:', err);
	}
}

export async function launchHoniPlug(app: App): Promise<void> {
	await loggingUncaughtErrors(() => launchAll(app));
}

/** 画面の後に読むプラグインを起こす。launchHoniPlug の後、画面を開いてから呼ぶ */
export function launchShownHoniPlug(): void {
	launchAfterScreen?.();
}

export const pluginIconOf = (id: string): string | undefined => forSettings?.iconOf(id);

/**
 * 設定のページを開いた時に呼ぶ。開いた時に読むプラグインも起こす（id が null なら全部）
 * 返るのは、まだ読み込みが終わっていないかを答える関数
 */
export const readPluginsForSettings = (id: string | null): (() => boolean) => forSettings?.read(id) ?? (() => false);
