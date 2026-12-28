/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import { canDeleteData, stateOf } from '../../src/pages/admin/honiplug-plugins.state.js';
import type { AdminPlugin } from '../../src/pages/admin/honiplug-plugins.state.js';

/** ファイルの無いプラグインは、サーバーが、読み込めないものと同じ形で返し、installed だけが違う */
function broken(installed: boolean): AdminPlugin {
	return {
		name: 'gone', installed, version: null, description: null, icon: null, client: null, problems: [], texts: null, changedFiles: [],
		error: 'its files are not there: only its stored data is left', enabled: false, configured: false, usable: false,
		approval: null, declaration: null, declarationDigest: null, coreEvents: null, outbound: null, afterTurnOff: null,
	};
}

describe('honiplug の管理の行', () => {
	test('ファイルの無いものは removed、読み込めないだけのものは invalid', () => {
		expect(stateOf(broken(false))).toBe('removed');
		expect(stateOf(broken(true))).toBe('invalid');
	});

	test('データを消せるのは、ファイルの無いものと、切ってあるもの', () => {
		expect(canDeleteData({ installed: false, enabled: false })).toBe(true);
		expect(canDeleteData({ installed: true, enabled: false })).toBe(true);
		expect(canDeleteData({ installed: true, enabled: true })).toBe(false);
		expect(canDeleteData({ enabled: true })).toBe(false);
	});
});
