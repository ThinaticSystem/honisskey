/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { defineComponent, nextTick, reactive } from 'vue';
import { client, openClient } from './fakes.js';

const Part = defineComponent({ template: '' });
const page = (path: string, before: string | null, policies?: string[]) => ({ path, navigation: { before, policies } });

test('items of the navigation bar are put before the ones that they were declared for, in the order of the admin', async () => {
	const { startPlugins, navbarItemDef } = await openClient({
		clients: [
			client('late', { order: 1, client: { pages: [page('/late', 'games')] } }),
			client('early', { order: 0, client: { pages: [page('/early', 'games'), { path: '/early/more' }] } }),
			client('last', { client: { pages: [page('/last', 'gone')] } }),
		],
		code: { late: () => ({ pages: { '/late': Part } }), early: () => ({ pages: { '/early': Part } }), last: () => ({ pages: { '/last': Part } }) },
		words: { early: { _manifest: { title: 'Early' } } },
	});
	await startPlugins();
	await nextTick();

	expect(Object.keys(navbarItemDef)).toEqual(['notifications', 'honiplug:early:/early', 'honiplug:late:/late', 'games', 'support', 'honiplug:last:/last']);
	expect(navbarItemDef['honiplug:early:/early' as never]).toMatchObject({ title: 'Early', to: '/early' });
});

test('an item goes and comes with the policy of the role and with what the plugin says', async () => {
	const shown = reactive({ value: true });
	const { startPlugins, navbarItemDef } = await openClient({
		clients: [client('mine', { client: { pages: [page('/mine', null, ['canListen', 'canStream'])] } })],
		policies: { 'mine:canListen': false, 'mine:canStream': true },
		code: { mine: () => ({ pages: { '/mine': Part }, navigation: { visible: () => shown.value } }) },
	});
	await startPlugins();
	await nextTick();
	expect(navbarItemDef).toHaveProperty(['honiplug:mine:/mine']);

	shown.value = false;
	await nextTick();
	expect(navbarItemDef).not.toHaveProperty(['honiplug:mine:/mine']);

	shown.value = true;
	const { $i } = await import('@/i.js');
	$i!.policies['mine:canStream' as 'canPublicNote'] = false;
	await nextTick();
	expect(navbarItemDef).not.toHaveProperty(['honiplug:mine:/mine']);
});

test('two plugins can have a widget of the same name, and one that was not declared is not offered', async () => {
	const { startPlugins, pluginWidgetNames, widgetTitle } = await openClient({
		clients: ['one', 'two'].map(id => client(id, { client: { widgets: [{ name: 'list' }, { name: 'empty' }] } })),
		code: { one: () => ({ widgets: { list: Part, secret: Part } }), two: () => ({ widgets: { list: Part } }) },
		words: { one: { _manifest: { title: 'One', widgets: { list: 'List of one' } } }, two: { _manifest: { title: 'Two' } } },
	});
	// Before the code is there, all that is declared
	const started = startPlugins();
	expect(pluginWidgetNames.value).toHaveLength(4);
	await started;

	expect(pluginWidgetNames.value).toEqual(['honiplug:one:list', 'honiplug:two:list']);
	expect(pluginWidgetNames.value.map(widgetTitle)).toEqual(['List of one', 'Two']);
});

test('the button of the timeline is for those with a policy', async () => {
	const server = {
		clients: [client('mine', { client: { timelineButton: { policies: ['canListen'] } } })],
		code: { mine: () => ({ timelineButton: Part }) },
	};
	const without = await openClient(server);
	await without.startPlugins();
	expect(without.pluginTimelineTabs.value).toEqual([]);

	const { startPlugins, pluginTimelineTabs, stream } = await openClient({ ...server, policies: { 'mine:canListen': true } });
	await startPlugins();
	expect(pluginTimelineTabs.value).toHaveLength(1);

	stream.emit('pluginDisabled', { id: 'mine' });
	expect(pluginTimelineTabs.value).toEqual([]);
});

test('policies and achievements of plugins are in the lists of core', async () => {
	vi.resetModules();
	const { startPlugins } = await openClient({
		clients: [client('mine', { achievements: [{ name: 'first', image: 'medal.png', background: ['#000', '#fff'], frame: 'gold' }] })],
		policies: { 'canPublicNote': true, 'mine:limit': 3 },
		words: { mine: { _manifest: { achievements: { first: { title: 'The first' } } } } },
	});
	await startPlugins();

	const { ACHIEVEMENT_TYPES, ACHIEVEMENT_BADGES } = await import('@/utility/achievements.js');
	const { rolePolicies } = await import('misskey-js');
	const { achievementWords } = await import('@/honiplug/core-lists.js');

	expect(ACHIEVEMENT_TYPES).toContain('mine:first');
	expect(ACHIEVEMENT_BADGES['mine:first' as never]).toEqual({ img: '/plugin-assets/mine/digest-of-mine/medal.png', bg: 'linear-gradient(0deg, #000, #fff)', frame: 'gold' });
	expect(achievementWords('mine:first').title).toBe('The first');
	expect(rolePolicies.filter(name => name.includes(':'))).toEqual(['mine:limit']);
});
