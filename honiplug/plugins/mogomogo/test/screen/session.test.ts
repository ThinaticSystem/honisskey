/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createSession } from '../../screen/session/session.js';
import { library } from './fake-call-library.js';
import { apiError, createFakeHost, refuseWith, t, userOf } from './fake-host.js';

vi.mock('mogomogo/client', async original => (await import('./fake-call-library.js')).mockLibrary(original));

type Options = Parameters<typeof createFakeHost>[0];

/** 起きたことが、最後まで伝わるのを待つ（読み上げは、少し遅れて出る） */
const settle = () => vi.advanceTimersByTimeAsync(600);
const spoken = () => window.document.querySelector('[role=status]')?.textContent;

async function open(options?: Options) {
	const fake = createFakeHost(options);
	const onReminder = vi.fn();
	const session = createSession(fake.host);
	session.broadcasting.onReminder(onReminder);
	fake.channels.mogomogoingUsers._connected_();
	await settle();
	stops.push(fake.stop);

	return { ...fake, ...session, onReminder };
}

const stops: (() => void)[] = [];

beforeEach(() => {
	vi.useFakeTimers();
	vi.spyOn(console, 'error').mockImplementation(() => {});
	vi.spyOn(console, 'warn').mockImplementation(() => {});
	window.localStorage.clear();
	library.reset();
});

afterEach(() => {
	for (const stop of stops.splice(0)) stop();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe('モゴモゴしている人の一覧', () => {
	const idsOf = ({ broadcasters }: Awaited<ReturnType<typeof open>>) => broadcasters.state.users.map(user => user.id);

	test('初めに1回だけ取り、始めた人とやめた人の知らせで直す', async () => {
		const opened = await open();
		expect(idsOf(opened)).toEqual(['a', 'b']);
		expect(opened.sent('mogomogo/users')).toHaveLength(1);

		opened.channels.mogomogoingUsers.started(userOf('c'));
		opened.channels.mogomogoingUsers.stopped({ userId: 'a' });
		expect(idsOf(opened)).toEqual(['c', 'b']);
	});

	test('取っている間の知らせは、取った一覧に当てる', async () => {
		let answer = (_: unknown) => {};
		const opened = await open({ answers: { 'mogomogo/users': () => new Promise(resolve => { answer = resolve; }) } });
		opened.channels.mogomogoingUsers.stopped({ userId: 'a' });
		answer([userOf('a'), userOf('b')]);
		await settle();
		expect(idsOf(opened)).toEqual(['b']);
	});

	test('切れたら、つながるまで時々取り直し、つながったら取り直す', async () => {
		const opened = await open();
		await vi.advanceTimersByTimeAsync(60_000);
		expect(opened.sent('mogomogo/users')).toHaveLength(1);

		opened.channels.mogomogoingUsers._disconnected_();
		await vi.advanceTimersByTimeAsync(15_000);
		expect(opened.sent('mogomogo/users')).toHaveLength(2);

		opened.channels.mogomogoingUsers._connected_();
		await settle();
		expect(opened.sent('mogomogo/users')).toHaveLength(3);
	});

	test('ブロックを解除されたと知らされたら、取り直す。古い答えに備えて、1分後にもう1度', async () => {
		const opened = await open();
		opened.channels.main.mogomogoingUsersChanged({});
		await settle();
		expect(opened.sent('mogomogo/users')).toHaveLength(2);

		await vi.advanceTimersByTimeAsync(60_000);
		expect(opened.sent('mogomogo/users')).toHaveLength(3);
	});

	test('取れなければ、次の機会に取る', async () => {
		const opened = await open({ answers: { 'mogomogo/users': refuseWith('INTERNAL_ERROR') } });
		expect(opened.broadcasters.state.fetched).toBe(false);

		opened.answers['mogomogo/users'] = () => [userOf('a')];
		await vi.advanceTimersByTimeAsync(15_000);
		expect(idsOf(opened)).toEqual(['a']);
	});

	test('ミュートしている人は、調べて、印だけに出す。ほかの人は調べない', async () => {
		const opened = await open();
		await opened.broadcasters.lookUp({ ...userOf('muted'), isMuted: true });
		await opened.broadcasters.lookUp({ ...userOf('other'), isMuted: false });

		expect(opened.sent('mogomogo/show')).toEqual([{ userId: 'muted' }]);
		expect(opened.isMarked('muted')).toBe(true);
		expect(idsOf(opened)).not.toContain('muted');

		opened.channels.mogomogoingUsers.stopped({ userId: 'muted' });
		expect(opened.isMarked('muted')).toBe(false);
	});

	test('聞けなくなったら、ほかの人の印は消える', async () => {
		const opened = await open();
		expect(opened.isMarked('a')).toBe(true);
		opened.allowed.canListenMogomogo = false;
		expect(opened.isMarked('a')).toBe(false);
	});
});

describe('モゴモゴする', () => {
	test('始めて、人数が届き、やめる', async () => {
		const { broadcasting, channels, sent, host, isMarked } = await open();
		const starting = broadcasting.start();
		expect(broadcasting.isInTransition()).toBe(true);
		await starting;
		await settle();

		expect(broadcasting.state.status).toBe('live');
		expect(isMarked('me')).toBe(true);
		expect(spoken()).toBe(t('announceStarted'));
		expect(library.sessions[0].options).toMatchObject({ maxBitrate: 128_000, keepAliveInterval: 20_000, reminderInterval: 900_000 });
		expect(host.claimAchievement).toHaveBeenLastCalledWith('mogomogo1');

		channels.main.mogomogoListenersCountUpdated({ listenersCount: 5 });
		await settle();
		expect(broadcasting.state.listeners).toBe(5);
		expect(host.claimAchievement).toHaveBeenLastCalledWith('mogomogoListeners5');

		await broadcasting.stop();
		await settle();
		expect(broadcasting.state).toMatchObject({ status: 'idle', listeners: 0 });
		expect(sent('mogomogo/speak/stop')).toEqual([{ sessionId: 'speak-1' }]);
		expect(spoken()).toBe(t('announceStopped'));
		expect(host.toast).not.toHaveBeenCalled();
	});

	test('始められなければ、元に戻る', async () => {
		const { broadcasting } = await open({ answers: { 'mogomogo/speak/start': refuseWith('MOGOMOGO_UNAVAILABLE') } });
		await expect(broadcasting.start()).rejects.toMatchObject({ code: 'MOGOMOGO_UNAVAILABLE' });
		expect(broadcasting.state.status).toBe('idle');
	});

	test('始めている途中にプラグインが止められたら、始まった分を残さない', async () => {
		const { broadcasting, stop, sent } = await open();
		const starting = broadcasting.start();
		stop();
		await expect(starting).rejects.toBeDefined();
		expect(broadcasting.state.status).toBe('idle');
		expect(sent('mogomogo/speak/stop')).toHaveLength(sent('mogomogo/speak/start').length);
	});

	test('生きている知らせの答えを、続ける・終わるに分ける', async () => {
		const { broadcasting, answers } = await open();
		await broadcasting.start();
		const { transport } = library.sessions[0].options;
		const keepAlive = () => transport.keepAlive({ mogomogoSessionId: 'speak-1' });

		answers['mogomogo/speak/keep-alive'] = () => ({ listenersCount: 3 });
		expect(await keepAlive()).toEqual({ isActive: true, tappersCount: 3 });

		for (const [code, answer] of [
			['NOT_MOGOMOGOING', { isActive: false }],
			['MOGOMOGO_DISABLED', { isActive: false }],
			['MOGOMOGO_REPLACED', { isActive: false, reason: 'replaced' }],
			['MOGOMOGO_NOT_ALLOWED', { isActive: false, reason: 'rejected' }],
		] as const) {
			answers['mogomogo/speak/keep-alive'] = refuseWith(code);
			expect(await keepAlive()).toEqual(answer);
		}

		answers['mogomogo/speak/keep-alive'] = refuseWith('HONIPLUG_BUSY');
		await expect(keepAlive()).rejects.toEqual(apiError('HONIPLUG_BUSY'));
	});

	test.each([
		['replaced', 'endedReplaced'],
		['rejected', '_errors.notAllowed'],
		['sessionLost', 'endedSessionLost'],
		['backendUnreachable', 'endedBackendUnreachable'],
		['connectionFailed', 'connectionFailed'],
	] as const)('自分で止めたのではない終わり（%s）は、わけを出して、やめたことを読み上げる', async (reason, words) => {
		const { broadcasting, host } = await open();
		await broadcasting.start();
		library.sessions[0].end(reason);
		await settle();
		expect(broadcasting.state.status).toBe('idle');
		expect(host.toast).toHaveBeenCalledWith(t(words));
		expect(spoken()).toBe(t('announceStopped'));
	});

	test('モデレーターに止められたら、すぐ止めて、そう読み上げる', async () => {
		const { broadcasting, channels, host, sent } = await open();
		await broadcasting.start();
		channels.main.mogomogoStoppedByModerator();
		await settle();
		expect(sent('mogomogo/speak/stop')).toHaveLength(1);
		expect(host.toast).toHaveBeenCalledWith(t('stoppedByModerator'));
		expect(spoken()).toBe(t('stoppedByModerator'));
	});

	test('つなぎ直しと、サーバーに届かない様子を映す', async () => {
		const { broadcasting } = await open();
		await broadcasting.start();
		const [call] = library.sessions;

		call.emit('reconnecting');
		call.emit('backendReachable', false, new Error());
		expect(broadcasting.state).toMatchObject({ reconnecting: true, unreachable: true });

		call.emit('reconnected');
		call.emit('backendReachable', true);
		expect(broadcasting.state).toMatchObject({ reconnecting: false, unreachable: false });
	});

	test('お知らせの間隔は、配信中でもすぐ変わる', async () => {
		const { broadcasting, settings, onReminder } = await open({ settings: { reminderIntervalMinutes: 30 } });
		await broadcasting.start();
		const [call] = library.sessions;
		expect(call.options).toMatchObject({ reminderInterval: 1_800_000 });

		settings.change({ reminderIntervalMinutes: 1 });
		await settle();
		settings.change({ reminder: false });
		await settle();
		expect(call.setReminderInterval.mock.calls).toEqual([[60_000], [undefined]]);

		call.emit('reminder', 60_000);
		expect(onReminder).toHaveBeenCalledWith(60_000);
	});
});

describe('入力デバイス', () => {
	test('選ぶと、配信中なら切り替え、デバイスごとのチャンネルと共に端末に覚える', async () => {
		const { broadcasting, devices } = await open();
		await broadcasting.start();
		await broadcasting.selectDevice('usb');
		await broadcasting.setChannelMode('left');
		expect(library.sessions[0]).toMatchObject({ deviceId: 'usb', channelMode: 'left' });

		await broadcasting.selectDevice(null);
		expect(devices.state).toMatchObject({ id: null, channelMode: 'stereo' });
		await broadcasting.selectDevice('usb');
		expect(devices.state).toMatchObject({ id: 'usb', channelMode: 'left' });

		const again = await open();
		expect(again.devices.state).toMatchObject({ id: 'usb', channelMode: 'left', unavailable: false });
	});

	test('切り替えられなければ、前のまま', async () => {
		const { broadcasting, devices } = await open();
		await broadcasting.start();
		library.failure = new Error('in use');
		await expect(broadcasting.selectDevice('usb')).rejects.toThrow('in use');
		expect(devices.state.id).toBeNull();
		expect(broadcasting.isInTransition()).toBe(false);
	});

	test('前に選んだデバイスが無ければ、既定にして、1度だけ読み上げる。許可の前は判断しない', async () => {
		window.localStorage.setItem('mogomogo:inputDevice', JSON.stringify({ id: 'gone', label: 'Old Mic' }));
		library.permitted = false;
		const { broadcasting, devices } = await open();
		expect(devices.choices()).toEqual([{ id: 'gone', label: 'Old Mic' }]);

		library.permitted = true;
		await broadcasting.loadDevices();
		await settle();
		expect(devices.state).toMatchObject({ id: null, unavailable: true });
		expect(spoken()).toBe(t('deviceUnavailable'));

		window.document.querySelector('[role=status]')!.textContent = '';
		await broadcasting.loadDevices();
		await settle();
		expect(spoken()).toBe('');
	});

	test('始めた時に無ければ、既定で始めて、続けて読み上げる', async () => {
		window.localStorage.setItem('mogomogo:inputDevice', JSON.stringify({ id: 'gone', label: 'Old Mic' }));
		library.permitted = false;
		const { broadcasting, devices } = await open();
		await broadcasting.start();
		await settle();
		expect(devices.state).toMatchObject({ id: null, unavailable: true });
		expect(spoken()).toBe(`${t('announceStarted')} ${t('deviceUnavailable')}`);
	});

	test.each([[true], [false]])('配信中に使えなくなったら、1度だけ尋ねて、切り替えるかやめる（切り替える: %s）', async isSwitching => {
		const { broadcasting, devices, host } = await open();
		await broadcasting.selectDevice('usb');
		await broadcasting.start();
		host.confirm.mockResolvedValue(isSwitching);

		library.sessions[0].emit('inputEnded');
		library.sessions[0].emit('inputEnded');
		await settle();

		expect(host.confirm).toHaveBeenCalledOnce();
		expect(host.confirm).toHaveBeenCalledWith(expect.objectContaining({ title: t('inputEndedTitle'), okText: t('switchToDefaultDevice'), cancelText: t('stop') }));
		if (!isSwitching) {
			expect(broadcasting.state.status).toBe('idle');
		} else {
			expect(library.sessions[0].deviceId).toBeUndefined();
			expect(devices.state).toMatchObject({ id: null, unavailable: true });
			expect(window.localStorage.getItem('mogomogo:inputDevice')).toContain('usb');
		}
	});
});

describe('聞き耳', () => {
	const earOf = ({ listening }: Awaited<ReturnType<typeof open>>, id: string) => listening.ears.get(id)!;

	test('立てて、つなぐ間に変えた音量が効き、畳む', async () => {
		const opened = await open();
		const { listening, host, sent } = opened;
		const connecting = listening.listen(userOf('a'));
		expect(earOf(opened, 'a').session).toBeNull();
		listening.setVolume('a', 0.4);
		await connecting;
		await settle();

		expect(library.sessions[0].volume).toBe(0.4);
		expect(host.claimAchievement).toHaveBeenCalledWith('prickEars1');
		expect(spoken()).toBe(t('announcePrickedEars', { name: 'A' }));

		await listening.fold('a');
		await settle();
		expect(listening.ears.size).toBe(0);
		expect(sent('mogomogo/listen/stop')).toEqual([{ sessionId: 'listen-1' }]);
		expect(spoken()).toBe(t('announceFoldedEars', { name: 'A' }));
	});

	test('つないでいる間に畳んだら、つながった分を止める', async () => {
		let answer = (_: unknown) => {};
		const { listening, sent, host } = await open({ answers: { 'mogomogo/listen/start': () => new Promise(resolve => { answer = resolve; }) } });
		const connecting = listening.listen(userOf('a'));
		await settle();
		await listening.fold('a');
		answer({ sessionId: 'late', tracks: [] });
		await connecting;
		expect(sent('mogomogo/listen/stop')).toEqual([{ sessionId: 'late' }]);
		expect(host.claimAchievement).not.toHaveBeenCalled();
	});

	test('もうやめていた相手は、一覧からも外す', async () => {
		const { listening, broadcasters } = await open({ answers: { 'mogomogo/listen/start': refuseWith('NOT_MOGOMOGOING') } });
		await expect(listening.listen(userOf('a'))).rejects.toEqual(apiError('NOT_MOGOMOGOING'));
		expect(listening.ears.size).toBe(0);
		expect(broadcasters.has('a')).toBe(false);
	});

	test('相手がやめたら、すぐ畳んで知らせる', async () => {
		const { listening, channels, host } = await open();
		await listening.listen(userOf('a'));
		channels.mogomogoingUsers.stopped({ userId: 'a' });
		await settle();
		expect(listening.ears.size).toBe(0);
		expect(host.toast.mock.calls).toEqual([[t('endedBy', { name: 'A' })]]);
	});

	test('相手が別の所で始め直したら、同じ音量で新しい方を聞く', async () => {
		const opened = await open();
		await opened.listening.listen(userOf('a'));
		opened.listening.setVolume('a', 0.3);
		opened.channels.mogomogoingUsers.started(userOf('a'));
		await settle();

		expect(opened.sent('mogomogo/listen/stop')).toEqual([{ sessionId: 'listen-1' }]);
		expect(earOf(opened, 'a')).toMatchObject({ volume: 0.3, session: { mogomogoSessionId: 'listen-2' } });
		expect(opened.host.toast).not.toHaveBeenCalled();
	});

	test('聞き直せなければ、名前とわけを出す', async () => {
		const { listening, channels, answers, host } = await open();
		await listening.listen(userOf('a'));
		answers['mogomogo/listen/start'] = refuseWith('MOGOMOGO_UNAVAILABLE');
		channels.mogomogoingUsers.started(userOf('a'));
		await settle();
		expect(host.toast).toHaveBeenCalledWith(`A: ${t('_errors.callServerUnavailable')}`);
	});

	test.each([
		['sessionLost', t('endedBy', { name: 'A' })],
		['rejected', t('_errors.listenNotAllowed')],
		['backendUnreachable', `A: ${t('earsFoldedBackendUnreachable')}`],
		['connectionFailed', `A: ${t('connectionFailed')}`],
	] as const)('勝手に終わったら（%s）、わけを出す', async (reason, text) => {
		const { listening, host } = await open();
		await listening.listen(userOf('a'));
		library.sessions[0].end(reason);
		await settle();
		expect(listening.ears.size).toBe(0);
		expect(host.toast).toHaveBeenCalledWith(text);
		expect(spoken()).toBe(text);
	});

	test('ブラウザーに止められた再生を、全部始め直す', async () => {
		library.playbackBlocked = true;
		const opened = await open();
		await Promise.all(['a', 'b'].map(id => opened.listening.listen(userOf(id))));
		expect(earOf(opened, 'a').blocked).toBe(true);
		await opened.listening.resume();
		expect([earOf(opened, 'a').blocked, earOf(opened, 'b').blocked]).toEqual([false, false]);
	});

	test('自分のモゴモゴへの聞き耳でも、相手のセッションでも、答えの変換は同じ決まり', async () => {
		const { listening, answers } = await open();
		await listening.listen(userOf('a'));
		const { transport } = library.sessions[0].options;
		const keepAlive = () => transport.keepAlive({ mogomogoSessionId: 'listen-1' });

		answers['mogomogo/listen/keep-alive'] = () => ({ isMogomogoing: false, listenersCount: 0 });
		expect(await keepAlive()).toEqual({ isActive: false });
		answers['mogomogo/listen/keep-alive'] = refuseWith('MOGOMOGO_LISTEN_NOT_ALLOWED');
		expect(await keepAlive()).toEqual({ isActive: false, reason: 'rejected' });
	});
});

test('プラグインが止められたら、配信も聞き耳も止め、ストリームと時計を離す', async () => {
	const { broadcasting, listening, stop, sent } = await open();
	await broadcasting.start();
	await listening.listen(userOf('a'));
	stop();
	await settle();
	expect(broadcasting.state.status).toBe('idle');
	expect(listening.ears.size).toBe(0);

	const { length } = sent('mogomogo/users');
	await vi.advanceTimersByTimeAsync(60_000);
	expect(sent('mogomogo/users')).toHaveLength(length);
});

test('タブを閉じる時に、止めたことをサーバーへ送る', async () => {
	const sendBeacon = vi.fn((_url: string, _body: Blob) => true);
	Object.assign(window.navigator, { sendBeacon });
	const { broadcasting, listening } = await open();
	await broadcasting.start();
	await listening.listen(userOf('a'));
	window.dispatchEvent(new Event('pagehide'));

	const sent = await Promise.all(sendBeacon.mock.calls.map(async ([url, body]) => [new URL(url).pathname, JSON.parse(await body.text())]));
	expect(sent).toEqual([
		['/api/mogomogo/speak/stop', { sessionId: 'speak-1', i: 'token' }],
		['/api/mogomogo/listen/stop', { sessionId: 'listen-2', i: 'token' }],
	]);
});
