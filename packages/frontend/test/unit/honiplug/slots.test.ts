/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import { defineComponent, nextTick } from 'vue';
import { client, openClient } from './fakes.js';

const Part = defineComponent({ template: '' });
const page = (path: string, before: string | null, policies?: string[]) => ({ path, navigation: { before, policies } });

test('items of the navigation bar are put before the ones that they were declared for, in the order of the admin', async () => {
	const { startHoniPlugs, navbarItemDef } = await openClient({
		clients: [
			client('late', { order: 1, client: { pages: [page('/late', 'games')] } }),
			client('early', { order: 0, client: { pages: [page('/early', 'games'), { path: '/early/more' }] } }),
			client('last', { client: { pages: [page('/last', 'gone')] } }),
		],
		code: { late: () => ({ pages: { '/late': Part } }), early: () => ({ pages: { '/early': Part } }), last: () => ({ pages: { '/last': Part } }) },
		words: { early: { _manifest: { title: 'Early' } } },
	});
	await startHoniPlugs();
	await nextTick();

	expect(Object.keys(navbarItemDef)).toEqual(['notifications', 'honiplug:early:/early', 'honiplug:late:/late', 'games', 'support', 'honiplug:last:/last']);
	expect(navbarItemDef['honiplug:early:/early' as never]).toMatchObject({ title: 'Early', to: '/early' });
});

test('an item goes with the policies of the role', async () => {
	const { startHoniPlugs, navbarItemDef } = await openClient({
		clients: [client('mine', { client: { pages: [page('/mine', null, ['canListen', 'canStream'])] } })],
		policies: { 'mine:canListen': false, 'mine:canStream': true },
		code: { mine: () => ({ pages: { '/mine': Part } }) },
	});
	await startHoniPlugs();
	await nextTick();
	expect(navbarItemDef).toHaveProperty(['honiplug:mine:/mine']);

	const { $i } = await import('@/i.js');
	$i!.policies['mine:canStream' as 'canPublicNote'] = false;
	await nextTick();
	expect(navbarItemDef).not.toHaveProperty(['honiplug:mine:/mine']);
});

test('two plugins can have a widget of the same name, and one that was not declared is not offered', async () => {
	const { startHoniPlugs, widgetNames, widgetTitle } = await openClient({
		clients: ['one', 'two'].map(id => client(id, { client: { widgets: [{ name: 'list' }, { name: 'empty' }] } })),
		code: { one: () => ({ widgets: { list: Part, secret: Part } }), two: () => ({ widgets: { list: Part } }) },
		words: { one: { _manifest: { title: 'One', widgets: { list: 'List of one' } } }, two: { _manifest: { title: 'Two' } } },
	});
	// Before the code is there, all that is declared
	const started = startHoniPlugs();
	const ofPlugins = () => widgetNames.value.filter(name => name.includes(':'));
	expect(ofPlugins()).toHaveLength(4);
	await started;

	expect(ofPlugins()).toEqual(['honiplug:one:list', 'honiplug:two:list']);
	expect(ofPlugins().map(widgetTitle)).toEqual(['List of one', 'Two']);
});

test('the button of the timeline is for those with a policy', async () => {
	const server = {
		clients: [client('mine', { client: { timelineButton: { policies: ['canListen'] } } })],
		code: { mine: () => ({ timelineButton: Part }) },
	};
	const without = await openClient(server);
	await without.startHoniPlugs();
	expect(without.honiPlugTimelineTabs.value).toEqual([]);

	const { startHoniPlugs, honiPlugTimelineTabs, stream } = await openClient({ ...server, policies: { 'mine:canListen': true } });
	await startHoniPlugs();
	expect(honiPlugTimelineTabs.value).toHaveLength(1);

	stream.emit('honiPlugDisabled', { id: 'mine' });
	expect(honiPlugTimelineTabs.value).toEqual([]);
});

test('policies and achievements of plugins are in the lists of core', async () => {
	vi.resetModules();
	const { startHoniPlugs } = await openClient({
		clients: [client('mine', { achievements: [{ name: 'first', icon: { type: 'image', src: 'client/medal.png' }, background: ['#000', '#fff'], frame: 'gold' }] })],
		policies: { 'canPublicNote': true, 'mine:limit': 3 },
		words: { mine: { _manifest: { achievements: { first: { title: 'The first' } } } } },
	});
	await startHoniPlugs();

	const { ACHIEVEMENT_TYPES, ACHIEVEMENT_BADGES } = await import('@/utility/achievements.js');
	const { rolePolicies } = await import('misskey-js');
	const { achievementWords } = await import('@/honiplug/core-lists.js');

	expect(ACHIEVEMENT_TYPES).toContain('mine:first');
	expect(ACHIEVEMENT_BADGES['mine:first' as never]).toEqual({ img: '/honiplug-assets/mine/digest-of-mine/client/medal.png', bg: 'linear-gradient(0deg, #000, #fff)', frame: 'gold' });
	expect(achievementWords('mine:first').title).toBe('The first');
	expect(rolePolicies.filter(name => name.includes(':'))).toEqual(['mine:limit']);
});

test('an icon is of the font, a picture of the plugin, or the one for all', async () => {
	const { startHoniPlugs, iconOf, pluginOf } = await openClient({
		clients: [
			client('font', { icon: { type: 'ti', name: 'microphone' } }),
			client('picture', { icon: { type: 'image', src: 'client/assets/icon.svg' } }),
			client('none'),
		],
	});
	await startHoniPlugs();

	expect(iconOf(pluginOf('font')!)).toBe('ti ti-microphone');
	expect(iconOf(pluginOf('none')!)).toBe('ti ti-plug');
	expect(iconOf(pluginOf('picture')!)).toBe('ti honiplug-icon-picture');
	expect(window.document.head.innerHTML).toContain('/honiplug-assets/picture/digest-of-picture/client/assets/icon.svg');
});
