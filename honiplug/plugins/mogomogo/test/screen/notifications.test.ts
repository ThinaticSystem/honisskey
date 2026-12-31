/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createNotifications } from '../../screen/notifications.js';
import { createSession } from '../../screen/session/session.js';
import { library } from './fake-call-library.js';
import { createFakeHost, t, userOf } from './fake-host.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

/** ボタンの付いた通知を出せるブラウザー */
const permission = { permission: 'granted', maxActions: 2, requestPermission: vi.fn(async () => 'granted') };

function open() {
	const fake = createFakeHost();
	const session = createSession(fake.host, () => {});
	return { ...fake, ...session, ...createNotifications(fake.host, session) };
}

const settle = () => vi.advanceTimersByTimeAsync(1000);

beforeEach(() => {
	vi.useFakeTimers();
	library.reset();
	vi.stubGlobal('Notification', Object.assign(class {
		actions = [];
	}, permission));
	Object.defineProperty(window.Notification.prototype, 'actions', { value: [], configurable: true });
	vi.spyOn(window.document, 'hasFocus').mockReturnValue(true);
});

afterEach(() => {
	vi.useRealTimers();
	vi.restoreAllMocks();
});

test('続いている間は、やめるボタンの付いた通知を出しておき、終わったら消す', async () => {
	const { broadcasting, listening, host } = open();
	await broadcasting.start();
	await listening.listen(userOf('a'));
	await settle();

	expect(host.notify).toHaveBeenCalledOnce();
	const [notice] = host.notify.mock.calls[0];
	expect(notice).toMatchObject({
		tag: 'status',
		title: t('mogomogoing'),
		body: `${t('listenersCount', { n: 0 })}\n${t('statusPrickingEars', { names: 'A' })}`,
		sticky: true,
		actions: [{ action: 'stop', title: t('stop') }, { action: 'foldAllEars', title: t('foldEars') }],
	});

	notice.onAction!('foldAllEars');
	notice.onAction!('stop');
	await settle();
	expect([broadcasting.state.status, listening.ears.size]).toEqual(['idle', 0]);
	expect(host.closeNotice).toHaveBeenCalledWith('status');
});

test('設定で切ると、出さない', async () => {
	const { broadcasting, settings, host } = open();
	settings.change({ statusNotification: false });
	await broadcasting.start();
	await settle();
	expect(host.notify).not.toHaveBeenCalled();
});

test('お知らせは、画面を見ていればトースト、裏にあれば通知。出せなければトースト', async () => {
	const { remind, host } = open();
	const text = `${t('reminderTitle')} ${t('reminderBody', { n: 15 })}`;
	await remind(900_000);
	expect(host.toast).toHaveBeenLastCalledWith(text);
	expect(host.notify).not.toHaveBeenCalled();

	vi.mocked(window.document.hasFocus).mockReturnValue(false);
	await remind(900_000);
	expect(host.notify).toHaveBeenLastCalledWith({ tag: 'reminder', title: t('reminderTitle'), body: t('reminderBody', { n: 15 }) });
	expect(host.toast).toHaveBeenCalledOnce();

	host.notify.mockResolvedValue(false);
	await remind(900_000);
	expect(host.toast).toHaveBeenCalledTimes(2);
});

test('許可は、まだ答えていない時だけ、わけを添えて求める', async () => {
	const { askPermission, host } = open();
	await askPermission();
	expect(permission.requestPermission).not.toHaveBeenCalled();

	Object.assign(window.Notification, { permission: 'default' });
	await askPermission();
	expect(permission.requestPermission).toHaveBeenCalledOnce();
	expect(host.toast).toHaveBeenCalledWith(t('pleaseAllowNotification'));
});
