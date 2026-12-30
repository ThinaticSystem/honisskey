/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { describe, expect, test } from 'vitest';
import type { AdminPlugin } from '@/pages/admin/honiplug-plugins.state.js';
import { blockedPathsOf, conflictsOf, hasChoice, placementFieldsOf, placementToSend, sameWordsOf } from '@/pages/admin/honiplug-plugins.placement.js';

const WORDS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
	'twin-a': { 'page.twin': '双子', 'page.twinLong': '双子（A）', 'widget.clock': '時計', 'widget.clockLong': '時計（双子A）' },
	'twin-b': { 'page.twin': '双子', 'page.twinLong': '双子（B）', 'widget.clock': '時計', 'widget.clockLong': '時計（双子B）' },
};
const wordOf = (plugin: AdminPlugin, key: string): string | null => WORDS[plugin.name]?.[key] ?? null;
const nothingIsCore = (): boolean => false;

function twin(id: 'a' | 'b', over: Partial<AdminPlugin> = {}): AdminPlugin {
	return {
		name: `twin-${id}`, installed: true, version: '1.0.0', description: null, icon: null,
		client: {
			entry: 'client.js', files: [],
			pages: [{ path: '/twin', alternatives: [`/twin-${id}`], titles: ['page.twin', 'page.twinLong'] }],
			widgets: [{ name: 'clock', titles: ['widget.clock', 'widget.clockLong'] }],
			uses: [], coreApi: [], fileCount: 1, totalBytes: 1,
		},
		problems: [], texts: null, changedFiles: [], error: null, enabled: true, configured: true, usable: true,
		approval: { status: 'approved', changed: [] },
		declaration: {
			manifest: {}, upstreams: [], secrets: [], permissions: [], endpoints: [], channels: [], userEvents: [], policies: [],
			moderationLogTypes: [], timers: [], subscribes: [], userSettings: null,
		},
		declarationDigest: 'd', coreEvents: null, outbound: null, afterTurnOff: null,
		configSchema: null, config: null, requirements: null, configDigest: null, placement: {}, placementDigest: 'p', orderDigest: 'o',
		runtime: { state: 'off', since: null, reason: null },
		...over,
	};
}

const takenB = (): AdminPlugin => twin('b', { problems: [{ kind: 'pagePathTaken', path: '/twin', by: 'twin-a' }] });

describe('choosing paths and names on the admin screen', () => {
	test('only a plugin that offers more than one is asked, and the default is not sent', () => {
		const fields = placementFieldsOf(takenB());
		expect(fields.map(x => [x.id, x.choices, x.current])).toStrictEqual([
			['path:/twin', ['/twin', '/twin-b'], '/twin'],
			['page:/twin', ['page.twin', 'page.twinLong'], 'page.twin'],
			['widget:clock', ['widget.clock', 'widget.clockLong'], 'widget.clock'],
		]);
		expect(placementToSend(fields, {})).toStrictEqual({});
		expect(placementToSend(fields, { 'path:/twin': '/twin-b', 'widget:clock': 'widget.clockLong' })).toStrictEqual({ pages: { '/twin': '/twin-b' }, titles: { 'widget:clock': 'widget.clockLong' } });
		const client = { entry: 'client.js', files: [], pages: [{ path: '/x' }], uses: [], coreApi: [], fileCount: 1, totalBytes: 1 };
		expect(placementFieldsOf(twin('a', { client }))).toStrictEqual([]);
	});

	test('what is stored is the current value of a field, and offers to reset', () => {
		const chosen = twin('b', { placement: { pages: { '/twin': '/twin-b' }, titles: { 'page:/twin': 'page.twinLong' } } });
		expect(placementFieldsOf(chosen).map(x => x.current)).toStrictEqual(['/twin-b', 'page.twinLong', 'widget.clock']);
		expect(hasChoice(chosen)).toBe(true);
		expect(hasChoice(twin('b'))).toBe(false);
	});

	test('a path another plugin holds is not offered, the own one is', () => {
		const plugins = [twin('a'), takenB()];
		const [field] = placementFieldsOf(plugins[1]);
		const blocked = blockedPathsOf(plugins, 'twin-b', field, nothingIsCore);
		expect(blocked('/twin')).toStrictEqual({ by: 'twin-a' });
		expect(blocked('/twin-b')).toBeNull();
		expect(blockedPathsOf(plugins, 'twin-a', placementFieldsOf(plugins[0])[0], nothingIsCore)('/twin')).toBeNull();
	});

	test('a page of the client is not offered, unless the plugin replaces it', () => {
		const plugin = twin('a');
		const [field] = placementFieldsOf(plugin);
		expect(blockedPathsOf([plugin], 'twin-a', field, path => path === '/twin-a')('/twin-a')).toStrictEqual({ core: true });
		expect(blockedPathsOf([plugin], 'twin-a', { ...field, replace: true }, path => path === '/twin-a')('/twin-a')).toBeNull();
	});
});

describe('what overlaps', () => {
	test('a path the server says is taken is reported to the plugin that lost it', () => {
		const conflicts = conflictsOf([twin('a'), takenB()], nothingIsCore, wordOf);
		expect(conflicts.get('twin-b')).toStrictEqual([{ kind: 'path', path: '/twin', at: '/twin', by: 'twin-a' }, { kind: 'widgetName', word: '時計', by: ['twin-a'] }]);
		expect(conflicts.get('twin-a')).toStrictEqual([{ kind: 'widgetName', word: '時計', by: ['twin-b'] }]);
	});

	test('a page at a path of the client is reported, and its name is not compared', () => {
		const conflicts = conflictsOf([twin('a', { placement: { pages: { '/twin': '/twin-a' } } })], path => path === '/twin-a', wordOf);
		expect(conflicts.get('twin-a')).toStrictEqual([{ kind: 'core', path: '/twin', at: '/twin-a' }]);
	});

	test('pages with the same word are reported once both are shown, and telling them apart ends it', () => {
		const separated = [twin('a'), twin('b', { placement: { pages: { '/twin': '/twin-b' } } })];
		expect(conflictsOf(separated, nothingIsCore, wordOf).get('twin-b')?.map(x => x.kind)).toStrictEqual(['pageName', 'widgetName']);
		const told = [twin('a'), twin('b', { placement: { pages: { '/twin': '/twin-b' }, titles: { 'page:/twin': 'page.twinLong', 'widget:clock': 'widget.clockLong' } } })];
		expect(conflictsOf(told, nothingIsCore, wordOf).size).toBe(0);
		expect(sameWordsOf(separated, 'twin-b', 'widgetName', '時計', nothingIsCore, wordOf)).toStrictEqual(['twin-a']);
		expect(sameWordsOf(separated, 'twin-b', 'widgetName', '時計（双子B）', nothingIsCore, wordOf)).toStrictEqual([]);
	});

	test('a plugin that is not approved, or whose screen code the server does not serve, is left out', () => {
		const pending = twin('b', { approval: { status: 'none', changed: [] } });
		expect(conflictsOf([twin('a'), pending], nothingIsCore, wordOf).size).toBe(0);
		const off = twin('b', { problems: [{ kind: 'clientCodeNotAllowed' }] });
		expect(conflictsOf([twin('a'), off], nothingIsCore, wordOf).size).toBe(0);
	});
});
