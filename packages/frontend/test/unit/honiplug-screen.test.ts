/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import * as mfm from 'mfm-js';
import { createClientHost } from '@/honiplug-clients.js';
import * as dialogs from '@/honiplug-dialogs.js';

const fakes = vi.hoisted(() => {
	const listeners = new Map<string, ((body?: unknown) => void)[]>();
	const stream = {
		state: 'initializing' as 'initializing' | 'connected' | 'reconnecting',
		on: (type: string, listener: (body?: unknown) => void) => listeners.set(type, [...listeners.get(type) ?? [], listener]),
		emit: (type: string) => (listeners.get(type) ?? []).forEach(listener => listener()),
		useChannel: () => ({ on: () => {} }),
	};
	const popups: Record<string, unknown>[] = [];
	return {
		stream,
		popups,
		reset: () => {
			listeners.clear();
			popups.length = 0;
			stream.state = 'initializing';
		},
	};
});

vi.mock('@/stream.js', () => ({ useStream: () => fakes.stream }));
// 本体の経路の表は、読み込むと本体の画面の全部を引き込むので、空にする
vi.mock('@/router.definition.js', () => ({ ROUTE_DEF: [] }));
vi.mock('@/router.js', () => ({ mainRouter: {}, useRouter: () => ({}) }));
vi.mock('@/os.js', () => ({
	popup: (_component: unknown, props: Record<string, unknown>) => {
		fakes.popups.push(props);
		return { dispose: () => {} };
	},
	toast: () => {},
}));

beforeEach(() => fakes.reset());

describe('切られた知らせの取りこぼし', () => {
	// 見始めるのは 1 回だけなので、ケースごとに module を作り直す
	beforeEach(() => {
		vi.resetModules();
		vi.useFakeTimers();
	});
	afterEach(() => vi.useRealTimers());

	/** 一覧の答えを、順に返す（尽きたら、最後の物を返し続ける） */
	async function watching(...answers: (ReadonlySet<string> | null)[]) {
		const ports = await import('@/honiplug-ports.js');
		const stopped: string[] = [];
		ports.onPluginStopped(id => stopped.push(id));
		const stillOn = vi.fn(async () => answers.length > 1 ? answers.shift()! : answers[0]);
		ports.watchServerForDisabled(() => ['mine'], stillOn);
		return { stopped, stillOn };
	}

	const connect = async () => {
		fakes.stream.state = 'connected';
		fakes.stream.emit('_connected_');
		await vi.advanceTimersByTimeAsync(0);
	};
	const disconnect = () => {
		fakes.stream.state = 'reconnecting';
		fakes.stream.emit('_disconnected_');
	};

	test('最初の接続の前に切られた物は、最初につながった時に切る', async () => {
		const { stopped } = await watching(new Set());

		await connect();

		expect(stopped).toStrictEqual(['mine']);
	});

	test('もうつながっている時に見始めても、一覧を確かめる', async () => {
		fakes.stream.state = 'connected';

		const { stopped } = await watching(new Set());
		await vi.advanceTimersByTimeAsync(0);

		expect(stopped).toStrictEqual(['mine']);
	});

	test('つなぎ直した後の一覧が 1 回取れなくても、取り直して切る', async () => {
		const { stopped, stillOn } = await watching(new Set(['mine']), null, new Set());
		await connect();
		disconnect();

		await connect();
		await vi.advanceTimersByTimeAsync(2_000);

		expect(stopped).toStrictEqual(['mine']);
		expect(stillOn).toHaveBeenCalledTimes(3);
	});

	test('取れない間は、間を倍にして（長くて 1 分）取り直す', async () => {
		const { stillOn } = await watching(null);
		await connect();
		const calls: number[] = [];

		for (const passedInMs of [1_999, 1, 3_999, 1, 8_000, 16_000, 31_999, 1, 59_999, 1]) {
			await vi.advanceTimersByTimeAsync(passedInMs);
			calls.push(stillOn.mock.calls.length);
		}

		expect(calls).toStrictEqual([1, 2, 2, 3, 4, 5, 5, 6, 6, 7]);
	});

	test('切れたら、待っている取り直しはやめる', async () => {
		const { stillOn } = await watching(null);
		await connect();

		disconnect();
		await vi.advanceTimersByTimeAsync(600_000);

		expect(stillOn).toHaveBeenCalledTimes(1);
	});
});

describe('プラグインが窓に渡した文', () => {
	const WRITTEN = '**bold** $[x2 big] @someone </plain><center>x</center>';

	/** MFM として読んだ時に、書いたとおりの文字だけになるか */
	const readAsMfm = (value: unknown) => mfm.parse(value as string).map(node => node.type === 'plain' ? node.children.map(x => x.props.text).join('') : node.type === 'text' ? node.props.text : `[${node.type}]`).join('');

	test.each(['confirm', 'alert'] as const)('%s の題と文は、ただの文字として出す。読み上げの名前は、書いたまま', (kind) => {
		dialogs[kind]({ title: WRITTEN, text: WRITTEN });

		expect([readAsMfm(fakes.popups[0].title), readAsMfm(fakes.popups[0].text), fakes.popups[0]['aria-label']]).toStrictEqual([WRITTEN, WRITTEN, WRITTEN]);
	});

	test('題の無い窓には、題を足さない', () => {
		dialogs.alert({ text: 'x' });

		expect(fakes.popups[0].title).toBeUndefined();
	});
});

describe('宣言に無いウィジェット', () => {
	type AddWidget = { widget: (widget: { name: string; title: string; mount: () => () => void; }) => { show: (on: boolean) => void; }; };

	function hostOf(declared: string[]) {
		const added: string[] = [];
		const host = { widget: (widget: { name: string; }) => { added.push(widget.name); return { show: () => {} }; }, dialog: {} };
		const client = { id: 'mine', pages: [], widgets: declared.map(name => ({ name })), achievements: [] };
		return { added, host: createClientHost(host as never, {} as never, client as never, new Map(), { title: 'Mine', names: {} }) as unknown as AddWidget };
	}

	test('宣言した名前は足す', () => {
		const { added, host } = hostOf(['box']);

		host.widget({ name: 'box', title: 'Box', mount: () => () => {} });

		expect(added).toStrictEqual(['box']);
	});

	test('宣言に無い名前は、記録して無視し、返った口は呼んでも何も起きない', () => {
		const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const { added, host } = hostOf(['box']);

		host.widget({ name: 'other', title: 'Other', mount: () => () => {} }).show(false);

		expect(added).toStrictEqual([]);
		expect(warn).toHaveBeenCalledWith(expect.any(String), 'mine', 'other');
		warn.mockRestore();
	});
});
