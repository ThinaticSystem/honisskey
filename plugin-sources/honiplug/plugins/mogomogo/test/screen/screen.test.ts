/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// 画面に置いた部品を、本物のキットで描いて、読み上げの名前とキーボードから確かめる

import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/vue';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import setup from '../../screen/index.js';
import { library } from './fake-call-library.js';
import { createFakeHost, refuseWith, t, userOf } from './fake-host.js';
import type { Slots } from 'honiplug-kit';
import type { Component } from 'vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { i18n } from '@/i18n.js';
import { themeManager } from '@/theme.js';
import { hideAllTips, resetAllTips } from '@/tips.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

async function open(pick: (slots: Slots) => Component | undefined, { props = {}, ...options }: Parameters<typeof createFakeHost>[0] & { props?: object } = {}) {
	const fake = createFakeHost(options);
	const slots = await setup(fake.host);
	stops.push(fake.stop);

	const draw = (component: Component) => render(component, {
		props,
		global: { components, directives } as object,
	});
	return { ...fake, slots, draw, view: draw(pick(slots)!) };
}

const page = (slots: Slots) => slots.pages!['/mogomogo'];
const listed = (id: string) => ({ props: { user: userOf(id) } });
const stops: (() => void)[] = [];

beforeEach(() => {
	vi.spyOn(themeManager, 'currentCompiledTheme', 'get').mockReturnValue({ panel: '#fff' });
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
	expect(await setup({ ...host, user: null })).toEqual({});
});

test('KT と kt は1つのボタンで、つなぐ間も押した後も、フォーカスが残る', async () => {
	const { view } = await open(page);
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
	const { view, host } = await open(page, { answers: { 'mogomogo/listen/start': refuseWith('MOGOMOGO_UNAVAILABLE') } });
	await fireEvent.click((await view.findAllByRole('button', { name: t('prickEars') }))[0]);
	await waitFor(() => expect(host.alert).toHaveBeenCalledWith(expect.objectContaining({ text: `${t('failedToPrickEars')}\n${t('_errors.callServerUnavailable')}` })));
});

test('許されたことだけを出す。どちらも許されていなければ、そう伝える', async () => {
	const { view, allowed } = await open(page, { policies: { canListenMogomogo: false } });
	expect(view.getByRole('button', { name: t('start') })).toBeTruthy();
	expect(view.queryByRole('region', { name: t('mogomogoingUsers') })).toBeNull();

	allowed.canMogomogo = false;
	await view.findByText(t('notAvailableForThisAccount'));
	expect(view.queryByRole('button', { name: t('start') })).toBeNull();
});

test('本体で全部のヒントを隠すと出ず、戻すとまた出る', async () => {
	const { view } = await open(page);
	expect(view.getByText(t('tip'))).toBeTruthy();
	hideAllTips();
	await waitFor(() => expect(view.queryByText(t('tip'))).toBeNull());
	resetAllTips();
	await view.findByText(t('tip'));
});

test('始めるボタンは、やめるボタンに替わる。機器は、開いた時に許可を求めて選べる', async () => {
	library.permitted = false;
	const { view } = await open(slots => slots.timelineButton);
	const button = view.getByRole('button', { name: t('start') });
	button.focus();
	await fireEvent.click(button);
	await waitFor(() => expect(button.getAttribute('aria-label')).toBe(t('stop')));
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
	const { view, slots, draw } = await open(slots => slots.persistent);
	expect(view.queryByRole('region')).toBeNull();

	const list = draw(slots.widgets!.broadcasters);
	await fireEvent.click((await list.findAllByRole('button', { name: t('prickEars') }))[0]);
	const player = within(await view.findByRole('region', { name: t('mogomogo') }));

	await fireEvent.click(await player.findByRole('button', { name: t('tapToPlay') }));
	const volume = await player.findByRole('group', { name: t('volumeOf', { name: 'A' }) });
	expect(within(volume).getByRole('slider')).toBeTruthy();

	library.sessions[0].emit('reconnecting');
	expect((await player.findByRole('status')).textContent).toContain(t('reconnectingConnection'));

	await fireEvent.click(player.getByRole('button', { name: t('foldEars') }));
	await waitFor(() => expect(view.queryByRole('region')).toBeNull());
});

test('ユーザーページでは、ミュートしている人も聞ける。自分の所には、ページへのリンクを出す', async () => {
	const muted = await open(slots => slots.userHeader, { props: { user: { ...userOf('muted'), isMuted: true } } });
	await muted.view.findByRole('button', { name: t('prickEars') });

	const own = await open(slots => slots.userHeader, listed('me'));
	expect(own.view.getByRole('link', { name: t('mogomogo') }).getAttribute('href')).toBe('/mogomogo');

	const idle = await open(slots => slots.userPopup, listed('idle'));
	expect(idle.view.container.childElementCount).toBe(0);
});

test('モデレーターは、確かめてから止める', async () => {
	const { view, host, sent } = await open(slots => slots.adminUser, { ...listed('a'), user: { isModerator: true } });
	host.confirm.mockResolvedValueOnce(false);
	const button = await view.findByRole('button', { name: t('stopAsModerator') });
	await fireEvent.click(button);
	await waitFor(() => expect(host.confirm).toHaveBeenCalledWith(expect.objectContaining({ text: t('stopAsModeratorConfirm') })));
	expect(sent('admin/mogomogo/stop')).toEqual([]);

	await fireEvent.click(button);
	await waitFor(() => expect(sent('admin/mogomogo/stop')).toEqual([{ userId: 'a' }]));
});

test('お知らせの間隔は、範囲の外ならわけを出し、中なら保存する', async () => {
	const { view, host } = await open(slots => slots.settings);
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

test('印は飾りで、読み上げない。動きを止める設定では、動かさない', async () => {
	const { slots, host, channels } = await open(slots => slots.avatarOverlay, listed('a'));
	const overlay = slots.avatarOverlay!;
	const draw = () => render(overlay, { props: { user: userOf('a') } as object }).container;

	await waitFor(() => expect(draw().querySelectorAll('[aria-hidden=true] img')).toHaveLength(2));
	host.animation = () => false;
	expect(draw().querySelectorAll('img')).toHaveLength(1);
	channels.mogomogoingUsers.stopped({ userId: 'a' });
	expect(draw().querySelectorAll('img')).toHaveLength(0);
});
