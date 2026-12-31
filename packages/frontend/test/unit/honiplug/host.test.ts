/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test, vi } from 'vitest';
import type { Host } from 'honiplug-kit/plugin.js';
import { client, openClient } from './fakes.js';

async function openHost(server: Partial<Parameters<typeof openClient>[0]> = {}, declared: Parameters<typeof client>[1] = {}) {
	let host!: Host;
	const opened = await openClient({ clients: [client('my-plugin', declared)], code: { 'my-plugin': given => { host = given; return {}; } }, ...server });
	await opened.startHoniPlugs();
	return { ...opened, host };
}

test('texts of a plugin are not read as MFM', async () => {
	const { host, os } = await openHost();
	await host.confirm({ title: '$[tada a]', text: '**a** </plain> @admin', okText: 'Go' });

	expect(os.confirm).toHaveBeenCalledWith({
		type: 'warning',
		okText: 'Go',
		title: '<plain>$[tada a]</plain>',
		text: '<plain>**a** <</plain><plain>/plain> @admin</plain>',
	});
});

test('its words come with their arguments, and a policy by its own name', async () => {
	const { host } = await openHost({
		words: { 'my-plugin': { menu: { hello: 'Hello, {name}! {other}' } } },
		policies: { 'my-plugin:limit': 3, 'other:limit': 5 },
	});

	expect(host.t('menu.hello', { name: 'Ai' })).toBe('Hello, Ai! {other}');
	expect(host.t('menu.constructor')).toBe('menu.constructor');
	expect(host.policy('limit')).toBe(3);
});

test('settings are kept in the registry of the account', async () => {
	const saved = vi.fn();
	const { host, api } = await openHost({
		api: { 'i/registry/get-all': () => ({ volume: 30 }), 'i/registry/set': saved },
	}, { client: { userSettings: { properties: { volume: { default: 50 }, loud: { default: true } } } } });

	expect({ ...host.settings }).toEqual({ volume: 30, loud: true });
	expect(api).toHaveBeenCalledWith('i/registry/get-all', { scope: ['client', 'honiplug', 'my_plugin'] });

	host.settings.volume = 10;
	expect(host.settings.volume).toBe(10);
	expect(saved).toHaveBeenCalledWith({ scope: ['client', 'honiplug', 'my_plugin'], key: 'volume', value: 10 });
});

test('a request that the server was too busy for is sent again, and no other', async () => {
	const refusal = (code: string) => ({ code, message: `Refused: ${code}` });
	const answer = vi.fn().mockRejectedValueOnce(refusal('HONIPLUG_BUSY')).mockResolvedValueOnce('done').mockRejectedValueOnce(refusal('INTERNAL_ERROR'));
	const { host } = await openHost({ api: { 'my-plugin/start': answer } });

	await expect(host.api('my-plugin/start')).resolves.toBe('done');
	const err = await host.api('my-plugin/start').catch(err => err);
	expect(err).toBeInstanceOf(Error);
	expect(err).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Refused: INTERNAL_ERROR' });
	expect(answer).toHaveBeenCalledTimes(3);
});

test('a channel tells when it was entered, and `main` gives only the events of the plugin', async () => {
	const { host, stream } = await openHost();
	const onNews = vi.fn();
	const onConnected = vi.fn();
	const onOwn = vi.fn();

	const leave = host.stream('news', { item: onNews, _connected_: onConnected });
	const news = stream.channels.find(({ channel }) => channel === 'my-plugin:news')!;
	expect(stream.sent).toEqual([{ type: 'connect', body: { channel: 'my-plugin:news', id: news.id, params: {}, pong: true } }]);
	expect(onConnected).not.toHaveBeenCalled();

	stream.emit('connected', { id: 'another' });
	stream.emit('connected', { id: news.id });
	expect(onConnected).toHaveBeenCalledOnce();
	news.emit('item', 1);
	expect(onNews).toHaveBeenCalledWith(1);

	host.stream('main', { changed: onOwn });
	stream.tell('changed');
	expect(onOwn).not.toHaveBeenCalled();
	stream.tell('my-plugin:changed');
	expect(onOwn).toHaveBeenCalledOnce();

	leave();
	expect(news.isLeft).toBe(true);
	expect(() => host.stream('news', {})).not.toThrow();
});
