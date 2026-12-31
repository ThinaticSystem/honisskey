/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 画面に置いた部品を、本物のキットで描いて、読み上げの名前とキーボードから確かめる

import { cleanup, fireEvent, hideAllTips, i18n, openPlugin, resetAllTips, waitFor, within } from 'honiplug-test/screen';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import setup from '../../screen/index.js';
import { library } from './fake-call-library.js';
import { createFakeHost, refuseWith, t, userOf } from './fake-host.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

type Place = Parameters<Awaited<ReturnType<typeof openPlugin>>['draw']>[0];

async function open(place: Place, { at, ...options }: Parameters<typeof createFakeHost>[0] & { at?: ReturnType<typeof userOf> } = {}) {
	const fake = createFakeHost(options);
	const opened = await openPlugin(setup, fake);
	stops.push(opened.stop);
	return { ...fake, ...opened, view: opened.draw(place, at)! };
}

const PAGE = 'pages:/mogomogo';
const stops: (() => void)[] = [];

beforeEach(() => {
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.localStorage.clear();
	library.reset();
});

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	cleanup();
	vi.restoreAllMocks();
});

test('ログインしていない人には、何も出さない', async () => {
	const { host } = createFakeHost();
	expect(await setup({ ...host, user: null })).toBeNull();
});

test('KT と kt は1つのボタンで、つなぐ間も押した後も、フォーカスが残る', async () => {
	const { view } = await open(PAGE);
	const [button] = await view.findAllByRole('button', { name: t('prickEars') });
	button.focus();

	await fireEvent.click(button);
	expect(button.getAttribute('aria-disabled')).toBe('true');
	await waitFor(() => expect(button.getAttribute('aria-label')).toBe(t('foldEars')));
	expect(button.getAttribute('aria-disabled')).not.toBe('true');
	expect(window.document.activeElement).toBe(button);

	await fireEvent.click(button);
	await waitFor(() => expect(button.getAttribute('aria-label')).toBe(t('prickEars')));
	expect(library.sessions[0].ended).toBe(true);
	expect(window.document.activeElement).toBe(button);
});

test('できなければ、何ができなかったかと、わけを窓に出す', async () => {
	const { view, host } = await open(PAGE, { answers: { 'mogomogo/listen/start': refuseWith('MOGOMOGO_UNAVAILABLE') } });
	await fireEvent.click((await view.findAllByRole('button', { name: t('prickEars') }))[0]);
	await waitFor(() => expect(host.alert).toHaveBeenCalledWith(expect.objectContaining({ text: `${t('failedToPrickEars')}\n${t('_errors.callServerUnavailable')}` })));
});

test('許されたことだけを出す。どちらも許されていなければ、そう伝える', async () => {
	const { view, allowed } = await open(PAGE, { policies: { canListenMogomogo: false } });
	expect(view.getByRole('button', { name: t('start') })).toBeTruthy();
	expect(view.queryByRole('region', { name: t('mogomogoingUsers') })).toBeNull();

	allowed.canMogomogo = false;
	await view.findByText(t('notAvailableForThisAccount'));
	expect(view.queryByRole('button', { name: t('start') })).toBeNull();
});

test('本体で全部のヒントを隠すと出ず、戻すとまた出る', async () => {
	const { view } = await open(PAGE);
	expect(view.getByText(t('tip'))).toBeTruthy();
	hideAllTips();
	await waitFor(() => expect(view.queryByText(t('tip'))).toBeNull());
	resetAllTips();
	await view.findByText(t('tip'));
});

test('始めるボタンは、やめるボタンに替わる。機器は、開いた時に許可を求めて選べる', async () => {
	library.permitted = false;
	const { view } = await open('timelineButton');
	const button = view.getByRole('button', { name: t('start') });
	button.focus();
	await fireEvent.click(button);
	await waitFor(() => expect(view.getByRole('button', { name: t('stop') })).toBe(button));
	expect(window.document.activeElement).toBe(button);
	expect(view.getByText(t('listenersCount', { n: 0 }))).toBeTruthy();

	library.permitted = true;
	await fireEvent.click(view.getByRole('button', { name: new RegExp(t('inputDevice')) }));
	await fireEvent.click(await view.findByRole('radio', { name: 'USB Mic' }));
	await waitFor(() => expect(library.sessions[0].deviceId).toBe('usb'));
	await fireEvent.click(view.getByRole('radio', { name: t('channelModeLeft') }));
	await waitFor(() => expect(library.sessions[0].channelMode).toBe('left'));
});

test('プレイヤーは、続いている間だけ出て、つながりの様子と、相手ごとの操作を持つ', async () => {
	library.playbackBlocked = true;
	const { view, draw } = await open('persistent');
	expect(view.queryByRole('region', { name: t('mogomogo') })).toBeNull();

	const list = draw('widgets:broadcasters')!;
	await fireEvent.click((await list.findAllByRole('button', { name: t('prickEars') }))[0]);
	const player = within(await view.findByRole('region', { name: t('mogomogo') }));

	await fireEvent.click(await player.findByRole('button', { name: t('tapToPlay') }));
	const volume = await player.findByRole('group', { name: `A: ${t('_fields.volume')}` });
	expect(within(volume).getByRole('slider')).toBeTruthy();

	library.sessions[0].emit('reconnecting');
	expect((await player.findByRole('status')).textContent).toContain(t('reconnectingConnection'));

	await fireEvent.click(player.getByRole('button', { name: t('foldEars') }));
	await waitFor(() => expect(view.queryByRole('region', { name: t('mogomogo') })).toBeNull());
});

test('ユーザーページでは、ミュートしている人も聞ける。自分の所には、ページを開くボタンを出す', async () => {
	const muted = await open('userHeader', { at: { ...userOf('muted'), isMuted: true } as never });
	await muted.view.findByRole('button', { name: t('prickEars') });

	const own = await open('userHeader', { at: userOf('me') });
	await fireEvent.click(own.view.getByRole('button', { name: t('mogomogo') }));
	await waitFor(() => expect(own.host.navigate).toHaveBeenCalledWith('/mogomogo'));

	const idle = await open('userPopup', { at: userOf('idle') });
	expect(idle.view.container.childElementCount).toBe(0);
});

test('モデレーターは、確かめてから止める', async () => {
	const { view, host, sent } = await open('adminUser', { at: userOf('a'), user: { isModerator: true } });
	host.confirm.mockResolvedValueOnce(false);
	const button = await view.findByRole('button', { name: t('stopAsModerator') });
	await fireEvent.click(button);
	await waitFor(() => expect(host.confirm).toHaveBeenCalledWith(expect.objectContaining({ text: t('stopAsModeratorConfirm') })));
	expect(sent('admin/mogomogo/stop')).toEqual([]);

	await fireEvent.click(button);
	await waitFor(() => expect(sent('admin/mogomogo/stop')).toEqual([{ userId: 'a' }]));
});

test('お知らせの間隔は、範囲の外ならわけを出し、中なら保存する', async () => {
	const { view, host } = await open('settings');
	await fireEvent.click(view.getByRole('button', { name: new RegExp(t('reminder')) }));
	const minutes = await view.findByRole('spinbutton', { name: new RegExp(t('reminderInterval')) });

	await fireEvent.update(minutes, '0');
	await fireEvent.click(await view.findByRole('button', { name: i18n.ts.save }));
	await view.findByText(t('reminderIntervalOutOfRange', { min: 1, max: 1440 }));

	await fireEvent.update(minutes, '30');
	await fireEvent.click(await view.findByRole('button', { name: i18n.ts.save }));
	await waitFor(() => expect(host.settings.reminderIntervalMinutes).toBe(30));

	await fireEvent.click(view.getByRole('checkbox', { name: t('enable') }));
	await waitFor(() => expect(host.settings.reminder).toBe(false));
});

test('モゴモゴしている人のアバターにだけ、印が付く', async () => {
	const { draw, view, channels } = await open('avatar', { at: userOf('a') });
	await waitFor(() => expect(view.container.querySelectorAll('[aria-hidden=true] img')).not.toHaveLength(0));
	expect(draw('avatar', userOf('idle'))!.container.querySelector('img')).toBeNull();

	channels.mogomogoingUsers.stopped({ userId: 'a' });
	await waitFor(() => expect(view.container.querySelector('img')).toBeNull());
});
