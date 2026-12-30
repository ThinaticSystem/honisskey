/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { canDeleteData, missingConfigOf, stateOf } from '@/pages/admin/honiplug-plugins.state.js';
import type { AdminPlugin, PluginState } from '@/pages/admin/honiplug-plugins.state.js';

/** ファイルの無いプラグインは、サーバーが、読み込めないものと同じ形で返し、installed だけが違う */
function broken(installed: boolean): AdminPlugin {
	return {
		name: 'gone', installed, version: null, description: null, icon: null, client: null, problems: [], texts: null, changedFiles: [],
		error: 'its files are not there: only its stored data is left', enabled: false, configured: false, usable: false,
		approval: null, declaration: null, declarationDigest: null, coreEvents: null, outbound: null, afterTurnOff: null,
		configSchema: null, config: null, requirements: null, configDigest: null, placement: null, placementDigest: null, orderDigest: 'o',
		runtime: { state: 'off', since: null, reason: null },
	};
}

/** 承認して有効にした、画面だけのプラグイン */
function approved(over: Partial<AdminPlugin> = {}): AdminPlugin {
	return {
		...broken(true),
		error: null, enabled: true, configured: true, usable: true,
		approval: { status: 'approved', changed: [] },
		declaration: {
			manifest: {}, upstreams: [], secrets: [], permissions: [], endpoints: [], channels: [], userEvents: [], policies: [],
			moderationLogTypes: [], timers: [], subscribes: [], userSettings: null,
		},
		...over,
	};
}

const runtime = (state: AdminPlugin['runtime']['state']): AdminPlugin['runtime'] => ({ state, since: null, reason: null });
const missing: AdminPlugin['requirements'] = [{ path: 'token', required: true, isSet: false, env: null }];

describe('honiplug の管理の行', () => {
	test.each([
		['ファイルが無い', broken(false), 'removed'],
		['読み込めない', broken(true), 'invalid'],
		['承認していない', approved({ approval: { status: 'none', changed: [] } }), 'pending'],
		['承認した物が変わった', approved({ approval: { status: 'changed', changed: ['version'] } }), 'changed'],
		['起動している最中', approved({ runtime: runtime('starting') }), 'preparing'],
		['起動をやり直している', approved({ runtime: runtime('retrying') }), 'retrying'],
		['止めたまま', approved({ runtime: runtime('halted') }), 'failed'],
		['動かせない', approved({ runtime: runtime('unavailable') }), 'failed'],
		['止めたままで、設定も足りない', approved({ runtime: runtime('halted'), configured: false, requirements: missing }), 'failed'],
		['設定が足りない', approved({ configured: false, requirements: missing }), 'missingConfig'],
		['設定が正しくない', approved({ configured: false }), 'badConfig'],
		['無効', approved({ enabled: false }), 'off'],
		['画面だけの物が有効', approved({ runtime: runtime('off') }), 'running'],
		['サーバー側で動いている', approved({ runtime: runtime('running') }), 'running'],
	] satisfies [string, AdminPlugin, PluginState][])('%s', (_, plugin, expected) => {
		expect(stateOf(plugin)).toBe(expected);
	});

	test('足りない設定は、必須で、まだ無い物', () => {
		const plugin = approved({
			requirements: [
				{ path: 'token', required: true, isSet: false, env: null },
				{ path: 'url', required: true, isSet: true, env: null },
				{ path: 'note', required: false, isSet: false, env: null },
			],
		});

		const paths = missingConfigOf(plugin);

		expect(paths).toStrictEqual(['token']);
	});

	test('データを消せるのは、ファイルの無いものと、切ってあるもの', () => {
		expect(canDeleteData({ installed: false, enabled: false })).toBe(true);
		expect(canDeleteData({ installed: true, enabled: false })).toBe(true);
		expect(canDeleteData({ installed: true, enabled: true })).toBe(false);
	});
});
