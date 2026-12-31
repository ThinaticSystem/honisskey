/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_DEVICE, mogomogo } from '../../screen/app.js';
import { createSession } from '../../screen/session/session.js';
import { library } from './fake-call-library.js';
import { createFakeHost, refuseWith, t, userOf } from './fake-host.js';
import type { Element, OperationView } from 'msie/core/app.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

async function open(options?: Parameters<typeof createFakeHost>[0]) {
	const fake = createFakeHost(options);
	const session = createSession(fake.host, () => {});
	const askNotificationPermission = vi.fn(async () => {});
	const surface = mogomogo({ host: fake.host, session, askNotificationPermission }).connect({ kind: 'person', client: null, identity: 'me' });
	await vi.waitFor(() => expect(session.broadcasters.fetched.value).toBe(true));

	return {
		...fake, session, surface, askNotificationPermission,
		run: async (name: string, input: object = {}, confirmed = false) => {
			let last: Partial<Element & { error: { code: string; message: string; retryAfter?: number } }> = {};
			for await (const element of surface.invoke(name, input, { confirmed })) last = element;
			return last.error;
		},
		read: (name: string) => {
			const result = surface.read(name);
			if (!result.ok) throw new Error(result.error.message);
			return result.value as any;
		},
		choicesOf: (name: string, field: string) => {
			const view = surface.describe().find(found => found.name === name) as OperationView;
			return (view.input as any).properties[field];
		},
	};
}

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.localStorage.clear();
	library.reset();
});

afterEach(() => vi.restoreAllMocks());

test('始める前に、通知の許可を求める。配信中は、やめることだけができる', async () => {
	const { run, surface, askNotificationPermission, read } = await open();
	expect([surface.can('start'), surface.can('stop')]).toEqual([true, false]);
	expect(await run('start')).toBeUndefined();
	expect(askNotificationPermission).toHaveBeenCalledOnce();
	expect(read('broadcast').live).toBe(true);
	expect([surface.can('start'), surface.can('stop')]).toEqual([false, true]);
	expect(await run('stop')).toBeUndefined();
	expect(read('broadcast').live).toBe(false);
});

test('失敗は、何ができなかったかと、わけ。混んでいる時だけ、やり直せる', async () => {
	const { run, routes } = await open({ answers: { 'mogomogo/speak/start': refuseWith('MOGOMOGO_UNAVAILABLE') } });
	expect(await run('start')).toMatchObject({ code: 'failed', message: `${t('failedToStart')}\n${t('_errors.callServerUnavailable')}` });

	routes['mogomogo/speak/start'] = refuseWith('HONIPLUG_BUSY');
	expect(await run('start')).toMatchObject({ code: 'rate_limited', message: `${t('failedToStart')}\n${t('busy')}`, retryAfter: 2 });
});

test('ロールで許されていないことは、できない。聞けない人には、一覧も見せない', async () => {
	const { surface, read, session } = await open({ policies: { canMogomogo: false, canListenMogomogo: false } });
	expect(['start', 'selectDevice', 'setChannelMode'].filter(name => surface.can(name))).toEqual([]);
	expect(session.broadcasters.users.value).toHaveLength(2);
	expect(read('broadcasters')).toEqual([]);
});

test('入力デバイスとチャンネルの選択肢。モノラルのデバイスでは1つだけ', async () => {
	const { run, choicesOf, surface, routes } = await open();
	await run('loadDevices');
	expect(choicesOf('selectDevice', 'device')).toMatchObject({
		enum: [DEFAULT_DEVICE, 'usb', 'line'],
		default: DEFAULT_DEVICE,
		'x-labels': { [DEFAULT_DEVICE]: t('defaultDevice'), usb: 'USB Mic', line: `${t('inputDevice')} 2` },
	});

	await run('selectDevice', { device: 'usb' });
	expect(choicesOf('selectDevice', 'device').default).toBe('usb');
	await run('setChannelMode', { mode: 'left' });
	expect(choicesOf('setChannelMode', 'mode')).toMatchObject({ enum: ['left', 'right', 'mono', 'stereo'], default: 'left' });

	library.inputChannelCount = 1;
	const { 'mogomogo/speak/start': answer } = routes;
	routes['mogomogo/speak/start'] = params => {
		expect(surface.can('selectDevice')).toBe(false);
		return answer(params);
	};
	await run('start');
	expect(surface.can('selectDevice')).toBe(true);
	expect(choicesOf('setChannelMode', 'mode')).toMatchObject({ 'x-labels': { mono: t('channelModeMonoInput') }, default: 'mono' });
});

test('聞き耳は、立てていない人に立て、立てている人だけを畳める', async () => {
	const { run, surface, read } = await open();
	const can = (name: string) => surface.can(name, { user: 'a' });
	expect([can('prickEars'), can('foldEars')]).toEqual([true, false]);
	expect(await run('prickEars', { user: 'a' })).toBeUndefined();
	expect([can('prickEars'), can('foldEars')]).toEqual([false, true]);
	expect(read('listening')).toMatchObject([{ id: 'a', name: 'A', acct: '@a', connecting: false, volume: 1 }]);

	await run('setVolume', { user: 'a', volume: 0.25 });
	expect(library.sessions[0].volume).toBe(0.25);
	await run('prickEars', { user: 'b' });
	expect(await run('foldAllEars')).toBeUndefined();
	expect(read('listening')).toEqual([]);
});

test('モデレーターは、聞けなくても、確かめてから止められる。ほかの人は止められない', async () => {
	const { run, sent, session } = await open({ user: { isModerator: true }, policies: { canListenMogomogo: false } });
	expect(await run('stopAsModerator', { user: 'a' })).toMatchObject({ code: 'confirmation_required', question: t('stopAsModeratorConfirm') });
	expect(sent('admin/mogomogo/stop')).toEqual([]);
	expect(await run('stopAsModerator', { user: 'a' }, true)).toBeUndefined();
	expect(sent('admin/mogomogo/stop')).toEqual([{ userId: 'a' }]);
	expect(session.broadcasters.has('a')).toBe(false);

	const other = await open();
	expect(await other.run('stopAsModerator', { user: 'a' }, true)).toBeDefined();
	expect(other.sent('admin/mogomogo/stop')).toEqual([]);
});

test('通知の設定は、欠けていれば既定。間隔は1分から1440分までの整数', async () => {
	const { run, read, host } = await open({ settings: { reminderIntervalMinutes: 'x' } });
	expect(read('notifications')).toEqual({ reminder: true, reminderIntervalMinutes: 15, statusNotification: true });

	for (const minutes of [0, 1441, 1.5]) {
		expect(await run('setReminderInterval', { minutes })).toMatchObject({ code: 'invalid_input', issues: [{ message: '1分から1440分までの整数で入力してください' }] });
	}
	await run('setReminderInterval', { minutes: 30 });
	await run('setReminder', { enabled: false });
	await run('setStatusNotification', { enabled: false });
	expect(host.settings).toEqual({ reminder: false, reminderIntervalMinutes: 30, statusNotification: false });
	expect(await run('setReminderInterval', { minutes: 5 })).toMatchObject({ code: 'unavailable' });
});

test('操作のほかで起きた変化も、描いている側に伝わる', async () => {
	const { surface, channels, read } = await open();
	const changed = vi.fn();
	surface.subscribe(changed);
	channels.mogomogoingUsers.started(userOf('c'));
	await vi.waitFor(() => expect(changed).toHaveBeenCalled());
	expect(read('broadcasters')).toHaveLength(3);
});
