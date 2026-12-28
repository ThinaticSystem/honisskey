/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, describe, expect, test, vi } from 'vitest';
import { cleanup, render } from '@testing-library/vue';
import { defineComponent, h, nextTick, onMounted, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { createPartPorts } from '@/honiplug-parts.js';
import { HoniPlugParts, useHoniPlugScope } from '@/honiplug-scope.js';
import { prefer } from '@/preferences.js';
import { closeTip, hideAllTips, pluginTips, resetAllTips } from '@/tips.js';
import { store } from '@/store.js';

vi.mock('@/i.js', async (importOriginal) => ({
	...await importOriginal<typeof import('@/i.js')>(),
	$i: { id: 'me', username: 'me', name: 'Me', host: null, avatarUrl: 'https://example.com/me.png', avatarBlurhash: null, avatarDecorations: [], emojis: {}, policies: {} },
}));

// ログインしている利用者にすると、端末の外の保存（レジストリ）を読みに行く
vi.mock('@/utility/misskey-api.js', async (importOriginal) => ({
	...await importOriginal<typeof import('@/utility/misskey-api.js')>(),
	misskeyApi: vi.fn(async () => ({})),
}));

function user(id: string, over: Partial<Misskey.entities.UserLite> = {}): Misskey.entities.UserLite {
	return {
		id, username: id, name: id.toUpperCase(), host: null,
		avatarUrl: `https://example.com/${id}.png`, avatarBlurhash: null, avatarDecorations: [], emojis: {}, onlineStatus: 'unknown',
		...over,
	} as Misskey.entities.UserLite;
}

/** 画面の部品と同じに、入れ物を 1 つ持って、貸した部品を描く */
function renderOwner() {
	const container = shallowRef<HTMLElement | null>(null);
	let owned: ReturnType<typeof useHoniPlugScope> | null = null;
	const Owner = defineComponent({
		setup() {
			const scope = useHoniPlugScope();
			owned = scope;
			onMounted(() => scope.own(container.value!));
			return () => [h('div', { ref: container }), h(HoniPlugParts, { scope })];
		},
	});
	const view = render(Owner, { global: { directives, components } });
	const spot = (parent: Node = container.value!): HTMLElement => {
		const element = window.document.createElement('span');
		parent.appendChild(element);
		return element;
	};
	return { view, scope: owned!, container: container.value!, spot };
}

afterEach(() => {
	cleanup();
	prefer.s.showAvatarDecorations = false;
});

describe('lent parts', () => {
	test('gives an avatar with the decorations, ears and name of the user the plugin told the host', async () => {
		prefer.s.showAvatarDecorations = true;
		const { spot } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('cat', { isCat: true, avatarDecorations: [{ id: 'd', url: 'https://example.com/decoration.png' }] as Misskey.entities.UserLite['avatarDecorations'] })]);

		const element = spot();
		const handle = ports.part(element, 'avatar', { userId: 'cat' });
		await nextTick();

		expect(handle).not.toBeNull();
		expect([...element.querySelectorAll('img')].map(x => x.getAttribute('src'))).toEqual(['https://example.com/cat.png', 'https://example.com/decoration.png']);
		expect(element.querySelectorAll('div').length).toBeGreaterThan(0);
	});

	test('gives a name with the custom emojis of the user', async () => {
		const { spot } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('remote', { name: 'A :party:', host: 'example.com', emojis: { party: 'https://example.com/party.png' } })]);

		const element = spot();
		ports.part(element, 'userName', { userId: 'remote' });
		await nextTick();

		expect(element.querySelector('img')?.getAttribute('src')).toContain('party.png');
	});

	test('gives nothing for an unknown user, an unknown part or an element without an owner', () => {
		const { spot } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('a')]);

		expect(ports.part(spot(), 'userName', { userId: 'b' })).toBeNull();
		expect(ports.part(spot(), 'button' as 'avatar', { userId: 'a' })).toBeNull();
		expect(ports.part(window.document.createElement('span'), 'userName', { userId: 'a' })).toBeNull();
	});

	test('knows the signed in user without being told', async () => {
		const { spot } = renderOwner();
		const element = spot();
		createPartPorts().part(element, 'userName', { userId: 'me' });
		await nextTick();

		expect(element.textContent).toBe('Me');
	});

	test('finds the owner through a shadow tree', async () => {
		const { spot, container } = renderOwner();
		const surface = window.document.createElement('div');
		container.appendChild(surface);
		const inner = window.document.createElement('p');
		surface.attachShadow({ mode: 'open' }).appendChild(inner);
		const ports = createPartPorts();
		ports.knowUsers([user('a')]);

		expect(ports.part(spot(inner), 'userName', { userId: 'a' })).not.toBeNull();
	});

	test('redraws when the known users are replaced and when the props change', async () => {
		const { spot } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('a'), user('b')]);
		const element = spot();
		const handle = ports.part(element, 'userName', { userId: 'a' })!;
		await nextTick();
		expect(element.textContent).toBe('A');

		ports.knowUsers([user('a', { name: 'renamed' }), user('b')]);
		await nextTick();
		expect(element.textContent).toBe('renamed');

		handle.update({ userId: 'b' });
		await nextTick();
		expect(element.textContent).toBe('B');

		ports.knowUsers([]);
		await nextTick();
		expect(element.textContent).toBe('');
	});

	test('leaves nothing after attaching and removing a hundred times', async () => {
		const { scope, spot, container } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('a')]);

		for (let i = 0; i < 100; i++) {
			const element = spot();
			const handle = ports.part(element, i % 2 === 0 ? 'avatar' : 'userName', { userId: 'a', link: false })!;
			await nextTick();
			handle.remove();
			handle.remove();
			await nextTick();
			expect(element.childNodes.length).toBe(0);
			element.remove();
		}
		expect(scope.parts.value).toEqual([]);
		expect(container.childNodes.length).toBe(0);
		expect(container.parentElement?.querySelectorAll('img, span').length).toBe(0);
	});

	test('removes every part when the owner goes away', async () => {
		const { view, spot, container } = renderOwner();
		const ports = createPartPorts();
		ports.knowUsers([user('a')]);
		const element = spot();
		const handle = ports.part(element, 'userName', { userId: 'a' })!;
		await nextTick();

		view.unmount();

		expect(element.textContent).toBe('');
		expect(ports.part(spot(container), 'userName', { userId: 'a' })).toBeNull();
		expect(() => handle.remove()).not.toThrow();
	});
});

describe('tips of a plugin', () => {
	afterEach(() => {
		resetAllTips();
	});

	test('are stored under the id of the plugin', () => {
		const tips = pluginTips('mogomogo');
		tips.close('home');

		expect(tips.isClosed('home')).toBe(true);
		expect(pluginTips('other').isClosed('home')).toBe(false);
		expect(store.r.tips.value['honiplug:mogomogo:home']).toBe(true);
	});

	test('follow hiding and showing all tips', () => {
		const tips = pluginTips('mogomogo');
		hideAllTips();
		expect(tips.isClosed('never-seen')).toBe(true);
		closeTip('deck');
		expect(tips.isClosed('never-seen')).toBe(true);

		resetAllTips();
		expect(tips.isClosed('never-seen')).toBe(false);
	});

	test('tell the watcher until it stops watching', async () => {
		const changed = vi.fn();
		const tips = pluginTips('mogomogo');
		const stop = tips.watch(changed);

		tips.closeAll();
		await nextTick();
		expect(changed).toHaveBeenCalledTimes(1);

		stop();
		resetAllTips();
		await nextTick();
		expect(changed).toHaveBeenCalledTimes(1);
	});
});
