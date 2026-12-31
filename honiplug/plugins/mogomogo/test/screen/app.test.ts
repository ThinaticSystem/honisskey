/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { withHost } from 'honiplug-test/screen';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { DEFAULT_DEVICE, mogomogo } from '../../screen/app.js';
import { useNotifications } from '../../screen/notifications.js';
import { useSession } from '../../screen/session/session.js';
import { library } from './fake-call-library.js';
import { createFakeHost, refuseWith, t, userOf } from './fake-host.js';
import type { Element, OperationView } from 'msie/core/app.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

/** 自分のモゴモゴを指す入力 */
const OWN = { broadcast: 'me' };

async function open(options?: Parameters<typeof createFakeHost>[0]) {
	const fake = createFakeHost(options);
	const { session, askPermission, surface } = withHost(fake.host, () => {
		const { askPermission } = Object.assign(useNotifications(), { askPermission: vi.fn(async () => {}), canShowStatus: true });
		return { session: useSession(), askPermission, surface: mogomogo(undefined).connect({ kind: 'person', client: null, identity: 'me' }) };
	});
	await vi.waitFor(() => expect(session.broadcasters.state.fetched).toBe(true));

	return {
		...fake, session, surface, askPermission,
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
	const { run, surface, askPermission, read } = await open();
	const can = () => ['start', 'stop'].filter(name => surface.can(name, OWN));
	expect([can(), read('onAir')]).toEqual([['start'], null]);
	expect(await run('start', OWN)).toBeUndefined();
	expect(askPermission).toHaveBeenCalledOnce();
	expect([can(), read('onAir')]).toEqual([['stop'], expect.objectContaining({ live: true, listeners: 0 })]);
	expect(await run('stop', OWN)).toBeUndefined();
	expect(can()).toEqual(['start']);
});

test('失敗は、何ができなかったかと、わけ。混んでいる時だけ、やり直せる', async () => {
	const { run, answers } = await open({ answers: { 'mogomogo/speak/start': refuseWith('MOGOMOGO_UNAVAILABLE') } });
	expect(await run('start', OWN)).toMatchObject({ code: 'failed', message: `${t('failedToStart')}\n${t('_errors.callServerUnavailable')}` });

	answers['mogomogo/speak/start'] = refuseWith('HONIPLUG_BUSY');
	expect(await run('start', OWN)).toMatchObject({ code: 'rate_limited', message: `${t('failedToStart')}\n${t('busy')}`, retryAfter: 2 });
});

test('ロールで許されていないことは、できない。聞けない人には、一覧も見せない', async () => {
	const { surface, read, session } = await open({ policies: { canMogomogo: false, canListenMogomogo: false } });
	expect(['selectDevice', 'setChannelMode', 'openPage'].filter(name => surface.can(name))).toEqual([]);
	expect(session.broadcasters.state.users).toHaveLength(2);
	expect(['broadcast', 'broadcasters', 'known', 'unavailable'].map(read)).toEqual([null, null, [], t('notAvailableForThisAccount')]);
});

test('入力デバイスとチャンネルの選択肢。モノラルのデバイスでは1つだけ', async () => {
	const { run, choicesOf, surface, answers } = await open();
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
	const { 'mogomogo/speak/start': answer } = answers;
	answers['mogomogo/speak/start'] = params => {
		expect(surface.can('selectDevice')).toBe(false);
		return answer(params);
	};
	await run('start', OWN);
	expect(surface.can('selectDevice')).toBe(true);
	expect(choicesOf('setChannelMode', 'mode')).toMatchObject({ 'x-labels': { mono: t('channelModeMonoInput') }, default: 'mono' });
});

test('聞き耳は、立てていない人に立て、立てている人だけを畳める', async () => {
	const { run, surface, read } = await open();
	const can = (name: string) => surface.can(name, { user: 'a' });
	expect([can('prickEars'), can('foldEars')]).toEqual([true, false]);
	expect(await run('prickEars', { user: 'a' })).toBeUndefined();
	expect([can('prickEars'), can('foldEars')]).toEqual([false, true]);
	expect(read('listening')).toMatchObject([{ id: 'a', name: 'A', connecting: false, volume: 1 }]);

	await run('setVolume', { user: 'a', volume: 0.25 });
	expect(library.sessions[0].volume).toBe(0.25);
	expect(await run('foldEars', { user: 'a' })).toBeUndefined();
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
	expect([read('reminder'), read('statusNotification')]).toEqual([t('reminderEvery', { n: 15 }), t('enabled')]);

	for (const minutes of [0, 1441, 1.5]) {
		expect(await run('setReminderInterval', { minutes })).toMatchObject({ code: 'invalid_input', issues: [{ message: '1分から1440分までの整数で入力してください' }] });
	}
	await run('setReminderInterval', { minutes: 30 });
	await run('setReminder', { enabled: false });
	await run('setStatusNotification', { enabled: false });
	expect(host.settings).toEqual({ reminder: false, reminderIntervalMinutes: 30, statusNotification: false });
	expect([read('reminder'), read('statusNotification')]).toEqual([t('none'), t('none')]);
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
