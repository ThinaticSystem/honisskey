/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴの状態と操作の宣言（MSIE）。画面に出る物は、全部ここにある。どこに出すかは index.ts、どう描くかはキットが決める
 */

import { app, caller, current, derived, operation, present, shortValueText, state, tone, unitText, valueText, weight } from 'msie';
import { choice, entity, fields, id, ref } from 'msie/schema/zod.js';
import { isVolumeAdjustable } from 'mogomogo/client';
import { z } from 'zod';
import { avatarMark, folder, icon, immediate, useHost } from 'honiplug-kit';
import { useNotifications } from './notifications.js';
import { nameOf } from './session/broadcasters.js';
import { toRefusal } from './session/errors.js';
import { REMINDER_INTERVAL_MINUTES } from './session/notification-settings.js';
import { useSession } from './session/session.js';
import type { ChannelMode } from 'mogomogo/client';
import type { UserLite } from './session/broadcasters.js';
import type { Connection } from './session/connection.js';

export const PAGE = '/mogomogo';

/** 既定のデバイスを表す選択肢 */
export const DEFAULT_DEVICE = '@default';

/** 相手を指す入力 */
type OnUser = { user: { id: string } };

type Allowed = { speak: boolean; listen: boolean };

export const mogomogo = app('mogomogo', () => {
	const { t, title, navigate } = useHost();
	const session = useSession();
	const notifications = useNotifications();

	const { me, broadcasters, broadcasting, devices, listening, settings } = session;
	const isModerator = me.isAdmin === true || me.isModerator === true;

	/** 失敗を、いまの言語の文にして投げ直す。入力は、宣言した形に MSIE が確かめてある */
	const run = <TInput>(work: (input: TInput) => unknown, failed?: string) => async (input: Record<string, unknown>): Promise<void> => {
		try {
			await work(input as TInput);
		} catch (error) {
			throw toRefusal(t, error, failed);
		}
	};

	//#region 見せない状態。操作の条件と、選択肢が依る

	const allowed = state('allowed', fields({ speak: z.boolean(), listen: z.boolean() }), {
		read: () => ({ speak: session.canSpeak(), listen: session.canListen() }),
	});

	const progress = state('progress', z.enum(['idle', 'starting', 'live', 'stopping']), { read: () => broadcasting.state.status });

	/** 選べる入力デバイスと、いまの設定 */
	const inputs = state('inputs', z.string(), {
		read: () => JSON.stringify([devices.choices(), devices.state.id, devices.state.channelMode, broadcasting.state.inputChannelCount]),
	});

	const fetched = state('fetched', z.boolean(), { read: () => broadcasters.state.fetched });
	const reminding = state('reminding', z.boolean(), { read: settings.reminder });

	/** 許されていないことは、画面に出ない（呼び出し元に依る条件は、「いまはできない」ではなく「許されていない」になる） */
	const whenAllowed = (isAllowed: (allowed: Allowed) => boolean) => derived([caller, allowed], ([, current]) => isAllowed(current as Allowed));

	//#endregion

	//#region 自分のモゴモゴ

	/** つながりが乱れている間は、人数の代わりに、わけを1つだけ */
	const describeConnection = ({ listeners, reconnecting, unreachable }: Connection) => ({
		reconnecting,
		unreachable: unreachable && !reconnecting,
		listeners: reconnecting || unreachable ? null : listeners,
	});
	const connection = (reconnecting: string) => ({
		reconnecting: z.boolean().meta({ title: reconnecting, ...tone.warning, ...icon({ type: 'ti', name: 'refresh' }) }),
		unreachable: z.boolean().meta({ title: t('reconnecting'), ...tone.warning, ...icon({ type: 'ti', name: 'wifi-off' }) }),
		listeners: z.int().meta({
			title: t('_fields.listeners'),
			...valueText(t('listenersCount')),
			...shortValueText(t('listenersCountShort')),
			...icon({ type: 'ti', name: 'ear' }),
		}).nullable(),
	});

	const own = entity('broadcast', fields({
		id: id(t('_fields.userId')),
		live: z.boolean().meta({ title: t('mogomogoing') }),
		...connection(t('reconnectingMutteringConnection')),
		deviceUnavailable: z.boolean().meta({ title: t('deviceUnavailable'), ...tone.warning }),
	}));
	const describeOwn = () => ({
		id: me.id,
		live: broadcasting.isLive(),
		...describeConnection(broadcasting.state),
		...(broadcasting.isLive() ? {} : { listeners: null }),
	});

	const broadcast = state('broadcast', own.nullable(), {
		read: () => session.canSpeak() ? { ...describeOwn(), deviceUnavailable: devices.state.unavailable } : null,
	});
	/** 続いている間だけある */
	const onAir = state('onAir', entity(own, own.omit({ deviceUnavailable: true })).nullable(), {
		read: () => broadcasting.isLive() ? describeOwn() : null,
	});
	const unavailable = state('unavailable', z.string().nullable(), {
		read: () => session.canSpeak() || session.canListen() ? null : t('notAvailableForThisAccount'),
	});

	const canChange = derived([allowed, progress], ([current, status]) => (current as Allowed).speak && status !== 'starting' && status !== 'stopping');

	const start = operation('start', {
		input: fields({ broadcast: ref(own, title, z.object({ live: z.literal(false) })) }),
		changes: [broadcast, onAir, progress, inputs],
		ensures: { broadcast: z.object({ live: z.literal(true) }) },
		run: run(async () => {
			await notifications.askPermission();
			await broadcasting.start();
		}, t('failedToStart')),
	});

	const stop = operation('stop', {
		input: fields({ broadcast: ref(own, title, z.object({ live: z.literal(true) })) }),
		changes: [broadcast, onAir, progress],
		ensures: { broadcast: z.object({ live: z.literal(false) }) },
		run: run(broadcasting.stop),
	});

	const loadDevices = operation('loadDevices', {
		changes: [inputs],
		run: run(() => broadcasting.loadDevices({ requestPermission: true })),
	});

	const selectDevice = operation('selectDevice', {
		input: derived([inputs], () => fields({
			device: choice<Record<string, string>>(t('inputDevice'), {
				[DEFAULT_DEVICE]: t('defaultDevice'),
				...Object.fromEntries(devices.choices().map((device, i) => [device.id, device.label || `${t('inputDevice')} ${i + 1}`])),
			}).meta({ default: devices.state.id ?? DEFAULT_DEVICE }),
		})),
		when: canChange,
		changes: [broadcast, inputs],
		run: run(({ device }: { device: string }) => broadcasting.selectDevice(device === DEFAULT_DEVICE ? null : device)),
	});

	const setChannelMode = operation('setChannelMode', {
		// モノラルのデバイスでは、どれを選んでも同じ音になる。選んでいた物は覚えたままにする
		input: derived([inputs], () => fields({
			mode: broadcasting.state.inputChannelCount === 1
				? choice(t('channelMode'), { mono: t('channelModeMonoInput') }).meta({ default: 'mono' })
				: choice(t('channelMode'), {
					left: t('channelModeLeft'),
					right: t('channelModeRight'),
					mono: t('channelModeMono'),
					stereo: t('channelModeStereo'),
				}).meta({ default: devices.state.channelMode }),
		})),
		when: canChange,
		changes: [inputs],
		run: run(({ mode }: { mode: ChannelMode }) => broadcasting.setChannelMode(mode)),
	});

	const openPage = operation('openPage', { when: whenAllowed(({ speak }) => speak), changes: [], run: () => navigate(PAGE) });

	//#endregion

	//#region ほかの人

	const person = entity('user', fields({
		id: id(t('_fields.userId')),
		name: z.string().meta({ title: t('_fields.name') }),
		mogomogoing: z.boolean().meta({ title: t('mogomogoing'), ...avatarMark('🎶') }),
		listening: z.boolean().meta({ title: t('statusPrickingEarsTitle') }),
		connecting: z.boolean().meta({ title: t('connecting') }),
		volume: z.number().meta({ title: t('_fields.volume') }),
		blocked: z.boolean().meta({ title: t('tapToPlay') }),
	}).meta({ title: t('_fields.user') }), { name: found => found.name });
	const describe = (user: UserLite) => {
		const ear = listening.ears.get(user.id);
		return {
			id: user.id,
			name: nameOf(user),
			mogomogoing: session.isMarked(user.id),
			listening: ear?.session != null,
			connecting: ear != null && ear.session == null,
			volume: ear?.volume ?? 1,
			blocked: ear?.blocked ?? false,
		};
	};

	const broadcasterList = state('broadcasters', z.array(person).nullable(), {
		read: () => session.canListen() ? broadcasters.state.users.filter(user => user.id !== me.id).map(describe) : null,
	});

	/** ミュートしている人と自分を含む、モゴモゴしている人。利用者が出ている所で使う。聞けないモデレーターも、止める相手を指せる */
	const known = state('known', z.array(person), {
		read: () => {
			const users = new Map([...broadcasters.state.users, ...broadcasters.lookedUp.values()].map(user => [user.id, user]));
			if (broadcasting.isLive()) users.set(me.id, me);
			return [...users.values()].filter(user => user.id === me.id || session.canListen() || isModerator).map(describe);
		},
	});

	const heard = entity(person, person.extend({
		...connection(t('reconnectingConnection')),
		connecting: z.boolean().meta({ title: t('connecting'), ...icon({ type: 'ti', name: 'plug-connected' }) }),
	}));
	const listeningTo = state('listening', z.array(heard), {
		read: () => [...listening.ears.values()].map(ear => ({
			...describe(ear.user),
			...describeConnection(ear),
			...(ear.session == null ? { listeners: null } : {}),
		})),
	});

	const people = [broadcasterList, known, listeningTo];

	const prickEars = operation('prickEars', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ listening: z.literal(false), connecting: z.literal(false) })) }),
		when: whenAllowed(({ listen }) => listen),
		changes: people,
		ensures: { user: z.object({ listening: z.literal(true) }) },
		run: run(({ user }: OnUser) => listening.listen(broadcasters.find(user.id)!), t('failedToPrickEars')),
	});

	const foldEars = operation('foldEars', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ listening: z.literal(true) })) }),
		changes: people,
		ensures: { user: z.object({ listening: z.literal(false) }) },
		run: run(({ user }: OnUser) => listening.fold(user.id)),
	});

	const resumePlayback = operation('resumePlayback', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ blocked: z.literal(true) })) }),
		changes: people,
		run: run(listening.resume),
	});

	const setVolume = operation('setVolume', {
		input: fields({
			user: ref(person, t('_fields.user'), z.object({ listening: z.literal(true), blocked: z.literal(false) })),
			volume: z.number().min(0).max(1).meta({ title: t('_fields.volume'), ...current('volume') }),
		}),
		// iOS では、音量は端末のボタンで決まる
		when: derived([caller], () => isVolumeAdjustable()),
		changes: people,
		run: run(({ user, volume }: OnUser & { volume: number }) => listening.setVolume(user.id, volume)),
	});

	const stopAsModerator = operation('stopAsModerator', {
		input: fields({ user: ref(person, t('_fields.user')) }),
		when: derived([caller], () => isModerator),
		changes: people,
		confirm: t('stopAsModeratorConfirm'),
		run: run(({ user }: OnUser) => session.stopAsModerator(user.id)),
	});

	//#endregion

	//#region 通知の設定

	const reminder = state('reminder', z.string(), {
		read: () => settings.reminder() ? t('reminderEvery', { n: settings.reminderIntervalMinutes() }) : t('none'),
	});
	/** 出せない端末では、無い */
	const statusNotification = state('statusNotification', z.string().nullable(), {
		read: () => notifications.canShowStatus ? t(settings.statusNotification() ? 'enabled' : 'none') : null,
	});

	const setReminder = operation('setReminder', {
		input: derived([reminder], () => fields({
			enabled: z.boolean().meta({ title: t('enable'), default: settings.reminder() }),
		})),
		changes: [reminder, reminding],
		run: run(({ enabled }: { enabled: boolean }) => settings.change({ reminder: enabled })),
	});

	const { min, max } = REMINDER_INTERVAL_MINUTES;
	const error = t('reminderIntervalOutOfRange', { min, max });
	const setReminderInterval = operation('setReminderInterval', {
		input: derived([reminder], () => fields({
			minutes: z.int({ error }).min(min, { error }).max(max, { error })
				.meta({ title: t('reminderInterval'), default: settings.reminderIntervalMinutes(), ...unitText(t('minute')) }),
		})),
		when: derived([reminding], ([isReminding]) => isReminding),
		changes: [reminder],
		run: run(({ minutes }: { minutes: number }) => settings.change({ reminderIntervalMinutes: minutes })),
	});

	const setStatusNotification = operation('setStatusNotification', {
		input: derived([statusNotification], () => fields({
			enabled: z.boolean().meta({
				title: t('enable'),
				description: [t('statusNotificationDescription'), ...(notifications.isPermitted() ? [] : [t('statusNotificationNotPermitted')])].join('\n'),
				default: settings.statusNotification(),
			}),
		})),
		changes: [statusNotification],
		run: run(({ enabled }: { enabled: boolean }) => settings.change({ statusNotification: enabled })),
	});

	//#endregion

	// 操作のほかで起きた変化（ストリームの知らせ、つながりの乱れなど）を、描いている側へ伝える
	const refresh = operation('refresh', {
		changes: [allowed, progress, inputs, reminding, broadcast, onAir, unavailable, fetched, ...people, reminder, statusNotification],
		run: () => {},
	});
	session.changes.subscribe(() => void refresh.invoke());

	//#region 名前と見せ方

	present(unavailable, { name: title });
	present(broadcast, { name: t('options'), purpose: `${t('tip')}\n${t('tipHeadphones')}` });
	present(onAir, { name: t('mogomogoing') });
	present(broadcasterList, { name: t('mogomogoingUsers'), empty: derived([fetched], ([isFetched]) => t(isFetched ? 'noMogomogoingUsers' : 'loading')) });
	present(known, { name: t('mogomogoingUsers') });
	present(listeningTo, { name: t('_fields.listeningTo') });
	present(reminder, { name: t('reminder') });
	present(statusNotification, { name: t('statusNotification') });

	present(loadDevices, { name: t('inputDevice') });
	present(selectDevice, { name: t('inputDevice'), ...icon({ type: 'ti', name: 'microphone' }), ...folder('loadDevices'), ...immediate(true) });
	present(setChannelMode, { name: t('channelMode'), ...immediate(true) });
	present(start, { name: t('start'), weight: weight.primary, ...icon({ type: 'ti', name: 'microphone' }) });
	present(stop, { name: t('stop'), weight: weight.danger, ...icon({ type: 'emoji', emoji: '🤐' }) });
	present(openPage, { name: title, ...icon({ type: 'ti', name: 'microphone' }) });

	present(prickEars, { name: t('prickEars'), shortName: t('prickEarsShort'), weight: weight.primary, ...icon({ type: 'emoji', emoji: '🐰' }) });
	present(foldEars, { name: t('foldEars'), shortName: t('foldEarsShort'), ...icon({ type: 'emoji', emoji: '🐶' }) });
	present(resumePlayback, { name: t('tapToPlay'), ...icon({ type: 'ti', name: 'player-play' }) });
	present(setVolume, { name: t('_fields.setVolume') });
	present(stopAsModerator, { name: t('stopAsModerator'), weight: weight.danger, ...icon({ type: 'ti', name: 'microphone-off' }) });

	present(setReminder, { name: t('_fields.setReminder'), ...immediate(true) });
	present(setReminderInterval, { name: t('_fields.setReminderInterval'), ...immediate(true) });
	present(setStatusNotification, { name: t('_fields.setStatusNotification'), ...immediate(true) });

	//#endregion
});
