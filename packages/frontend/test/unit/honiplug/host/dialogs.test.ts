/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { beforeEach, describe, expect, test, vi } from 'vitest';
import * as mfm from 'mfm-js';
import * as dialogs from '@/honiplug/host/dialogs.js';

const popups = vi.hoisted(() => [] as Record<string, unknown>[]);

// 本体の経路の表は、読み込むと本体の画面の全部を引き込むので、空にする
vi.mock('@/router.definition.js', () => ({ ROUTE_DEF: [] }));
vi.mock('@/router.js', () => ({ mainRouter: {}, useRouter: () => ({}) }));
vi.mock('@/os.js', () => ({
	popup: (_component: unknown, props: Record<string, unknown>) => {
		popups.push(props);
		return { dispose: () => {} };
	},
	toast: () => {},
}));

beforeEach(() => {
	popups.length = 0;
});

describe('プラグインが窓に渡した文', () => {
	const WRITTEN = '**bold** $[x2 big] @someone </plain><center>x</center>';

	/** MFM として読んだ時に、書いたとおりの文字だけになるか */
	const readAsMfm = (value: unknown) => mfm.parse(value as string).map(node => node.type === 'plain' ? node.children.map(x => x.props.text).join('') : node.type === 'text' ? node.props.text : `[${node.type}]`).join('');

	test.each(['confirm', 'alert'] as const)('%s の題と文は、ただの文字として出す。読み上げの名前は、書いたまま', (kind) => {
		dialogs[kind]({ title: WRITTEN, text: WRITTEN });

		expect([readAsMfm(popups[0].title), readAsMfm(popups[0].text), popups[0]['aria-label']]).toStrictEqual([WRITTEN, WRITTEN, WRITTEN]);
	});

	test('題の無い窓には、題を足さない', () => {
		dialogs.alert({ text: 'x' });

		expect(popups[0].title).toBeUndefined();
	});
});
