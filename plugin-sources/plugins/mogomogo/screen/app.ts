/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴの状態と操作の宣言（MSIE）。画面の部品は、ここに書いた名前で引く
 */

import { app, derived, itemprop, operation, present, state, tone, valueText, weight } from 'msie';
import { choice, entity, fields, id, ref } from 'msie/schema/zod.js';
import { watch } from 'vue';
import { z } from 'zod';
import { icon } from 'honiplug-kit';
import { nameOf } from './session/broadcasters.js';
import { toRefusal } from './session/errors.js';
import { REMINDER_INTERVAL_MINUTES } from './session/notification-settings.js';
import type { ChannelMode } from 'mogomogo/client';
import type { Host } from 'honiplug-kit';
import type { UserLite } from './session/broadcasters.js';
import type { Session } from './session/session.js';

/** 既定のデバイスを表す選択肢 */
export const DEFAULT_DEVICE = '@default';

/** 相手を指す入力 */
type OnUser = { user: { id: string } };

export const mogomogo = app('mogomogo', ({ host: { t, user: me }, session, askNotificationPermission }: {
	host: Host;
	session: Session;
	askNotificationPermission: () => Promise<void>;
}) => {
	const { broadcasters, broadcasting, devices, listening, settings } = session;
	const isModerator = me?.isAdmin === true || me?.isModerator === true;

	/** 失敗を、いまの言語の文にして投げ直す。入力は、宣言した形に MSIE が確かめてある */
	const run = <TInput>(work: (input: TInput) => unknown, title?: string) => async (input: Record<string, unknown>): Promise<void> => {
		try {
			await work(input as TInput);
		} catch (error) {
			throw toRefusal(t, error, title);
		}
	};

	const reads: (() => unknown)[] = [];
	/** Vue の値を読む状態 */
	const reactiveState = (name: string, schema: z.ZodType, read: () => unknown) => {
		reads.push(read);
		return state(name, schema, { read });
	};

	//#region 状態

	const connection = {
		listeners: z.int().meta({ title: t('_fields.listeners'), ...valueText(t('listenersCount')) }),
		unreachable: z.boolean().meta({ title: t('reconnecting'), ...tone.warning }),
	};

	const broadcast = reactiveState('broadcast', fields({
		live: z.boolean().meta({ title: t('mogomogoing') }),
		...connection,
		reconnecting: z.boolean().meta({ title: t('reconnectingMutteringConnection'), ...tone.warning }),
		deviceUnavailable: z.boolean().meta({ title: t('deviceUnavailable'), ...tone.warning }),
	}), () => {
		const { listeners, unreachable, reconnecting } = broadcasting.state;
		return { live: broadcasting.live.value, listeners, unreachable, reconnecting, deviceUnavailable: devices.state.unavailable };
	});

	/** モゴモゴしている人か、聞き耳を立てている相手 */
	const person = entity('user', fields({
		id: id(t('_fields.userId')),
		name: z.string().meta({ title: t('_fields.name') }),
		acct: z.string().meta({ title: t('_fields.acct'), ...itemprop.identifier }),
		listening: z.boolean().meta({ title: t('statusPrickingEarsTitle') }),
		connecting: z.boolean().meta({ title: t('connecting') }),
		...connection,
		reconnecting: z.boolean().meta({ title: t('reconnectingConnection'), ...tone.warning }),
		volume: z.number().meta({ title: t('_fields.volume') }),
		blocked: z.boolean().meta({ title: t('tapToPlay') }),
	}).meta({ title: t('_fields.user') }), { name: found => found.name });

	function describe(found: UserLite) {
		const ear = listening.ears.get(found.id);
		return {
			id: found.id,
			name: nameOf(found),
			acct: found.host == null ? `@${found.username}` : `@${found.username}@${found.host}`,
			listening: ear != null,
			connecting: ear != null && ear.session == null,
			listeners: ear?.listeners ?? 0,
			unreachable: ear?.unreachable ?? false,
			reconnecting: ear?.reconnecting ?? false,
			volume: ear?.volume ?? 1,
			blocked: ear?.blocked ?? false,
		};
	}

	/** 一覧は、聞ける人にだけ見せる。モデレーターは、聞けなくても、止める相手を指せる */
	const visible = (users: Iterable<UserLite>) =>
		session.canListen.value || isModerator ? [...users].filter(found => found.id !== me?.id).map(describe) : [];

	const broadcasterList = reactiveState('broadcasters', z.array(person), () => visible(broadcasters.users.value));
	const mutedBroadcasters = reactiveState('mutedBroadcasters', z.array(person), () => visible(broadcasters.lookedUp.values()));
	const listeningTo = reactiveState('listening', z.array(person), () => [...listening.ears.values()].map(ear => describe(ear.user)));

	const notifications = reactiveState('notifications', fields({
		reminder: z.boolean().meta({ title: t('reminder') }),
		reminderIntervalMinutes: z.int().meta({ title: t('reminderInterval'), ...valueText(t('reminderEvery')) }),
		statusNotification: z.boolean().meta({ title: t('statusNotification') }),
	}), () => ({
		reminder: settings.reminder.value,
		reminderIntervalMinutes: settings.reminderIntervalMinutes.value,
		statusNotification: settings.statusNotification.value,
	}));

	//#endregion

	//#region 操作

	const { live, inTransition } = broadcasting;
	/** 見せないが、操作の条件と選択肢が依る値 */
	const conditions = reactiveState('conditions', z.string(), () => JSON.stringify([
		session.canSpeak.value, session.canListen.value, live.value, inTransition.value,
		devices.choices(), devices.state.id, devices.state.channelMode, broadcasting.state.inputChannelCount,
	]));

	const canChangeInput = derived([conditions], () => session.canSpeak.value && !inTransition.value);
	const people = [broadcasterList, mutedBroadcasters, listeningTo];

	const start = operation('start', {
		when: derived([conditions], () => session.canSpeak.value && !live.value && !inTransition.value),
		changes: [broadcast, conditions],
		run: run(async () => {
			await askNotificationPermission();
			await broadcasting.start();
		}, t('failedToStart')),
	});

	const stop = operation('stop', {
		when: derived([conditions], () => live.value && !inTransition.value),
		changes: [broadcast, conditions],
		run: run(broadcasting.stop),
	});

	const loadDevices = operation('loadDevices', {
		changes: [conditions],
		run: run(() => broadcasting.loadDevices({ requestPermission: true })),
	});

	const selectDevice = operation('selectDevice', {
		input: derived([conditions], () => fields({
			device: choice<Record<string, string>>(t('inputDevice'), {
				[DEFAULT_DEVICE]: t('defaultDevice'),
				...Object.fromEntries(devices.choices().map((device, i) => [device.id, device.label || `${t('inputDevice')} ${i + 1}`])),
			}).meta({ default: devices.state.id ?? DEFAULT_DEVICE }),
		})),
		when: canChangeInput,
		changes: [broadcast, conditions],
		run: run(({ device }: { device: string }) => broadcasting.selectDevice(device === DEFAULT_DEVICE ? null : device)),
	});

	const setChannelMode = operation('setChannelMode', {
		// モノラルのデバイスでは、どれを選んでも同じ音になる。選んでいた物は覚えたままにする
		input: derived([conditions], () => fields({
			mode: broadcasting.state.inputChannelCount === 1
				? choice(t('channelMode'), { mono: t('channelModeMonoInput') }).meta({ default: 'mono' })
				: choice(t('channelMode'), {
					left: t('channelModeLeft'),
					right: t('channelModeRight'),
					mono: t('channelModeMono'),
					stereo: t('channelModeStereo'),
				}).meta({ default: devices.state.channelMode }),
		})),
		when: canChangeInput,
		changes: [conditions],
		run: run(({ mode }: { mode: ChannelMode }) => broadcasting.setChannelMode(mode)),
	});

	const prickEars = operation('prickEars', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ listening: z.literal(false) })) }),
		when: derived([conditions], () => session.canListen.value),
		changes: people,
		run: run(({ user }: OnUser) => listening.listen(broadcasters.find(user.id)!), t('failedToPrickEars')),
	});

	const foldEars = operation('foldEars', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ listening: z.literal(true), connecting: z.literal(false) })) }),
		changes: people,
		run: run(({ user }: OnUser) => listening.fold(user.id)),
	});

	const foldAllEars = operation('foldAllEars', { changes: people, run: run(listening.foldAll) });

	const resumePlayback = operation('resumePlayback', {
		input: fields({ user: ref(person, t('_fields.user'), z.object({ blocked: z.literal(true) })) }),
		changes: people,
		run: run(listening.resume),
	});

	const setVolume = operation('setVolume', {
		input: fields({
			user: ref(person, t('_fields.user'), z.object({ listening: z.literal(true) })),
			volume: z.number().min(0).max(1).meta({ title: t('_fields.volume') }),
		}),
		changes: people,
		run: run(({ user, volume }: OnUser & { volume: number }) => listening.setVolume(user.id, volume)),
	});

	const stopAsModerator = operation('stopAsModerator', {
		input: fields({ user: ref(person, t('_fields.user')) }),
		when: derived([conditions], () => isModerator),
		changes: people,
		confirm: t('stopAsModeratorConfirm'),
		run: run(({ user }: OnUser) => session.stopAsModerator(user.id)),
	});

	const setReminder = operation('setReminder', {
		input: derived([notifications], () => fields({
			enabled: z.boolean().meta({ title: t('enable'), default: settings.reminder.value }),
		})),
		changes: [notifications],
		run: run(({ enabled }: { enabled: boolean }) => settings.change({ reminder: enabled })),
	});

	const { min, max } = REMINDER_INTERVAL_MINUTES;
	const error = t('reminderIntervalOutOfRange', { min, max });
	const setReminderInterval = operation('setReminderInterval', {
		input: fields({ minutes: z.int({ error }).min(min, { error }).max(max, { error }).meta({ title: t('reminderInterval') }) }),
		when: derived([notifications], () => settings.reminder.value),
		changes: [notifications],
		run: run(({ minutes }: { minutes: number }) => settings.change({ reminderIntervalMinutes: minutes })),
	});

	const setStatusNotification = operation('setStatusNotification', {
		input: derived([notifications], () => fields({
			enabled: z.boolean().meta({ title: t('enable'), description: t('statusNotificationDescription'), default: settings.statusNotification.value }),
		})),
		changes: [notifications],
		run: run(({ enabled }: { enabled: boolean }) => settings.change({ statusNotification: enabled })),
	});

	//#endregion

	// 操作のほかで起きた変化（ストリームの知らせ、つながりの乱れなど）を、描いている側へ伝える
	const refresh = operation('refresh', { changes: [broadcast, notifications, conditions, ...people], run: () => {} });
	watch(() => reads.map(read => read()), () => refresh.invoke());

	//#region 見せ方

	present(broadcast, { name: t('options') });
	present(broadcasterList, { name: t('mogomogoingUsers'), empty: t('noMogomogoingUsers') });
	present(mutedBroadcasters, { name: t('mogomogoingUsers') });
	present(listeningTo, { name: t('_fields.listeningTo') });
	present(notifications, { name: t('statusNotification') });

	present(start, { name: t('start'), weight: weight.primary, ...icon('ti ti-microphone') });
	present(stop, { name: t('stop'), weight: weight.danger, ...icon('🤐') });
	present(loadDevices, { name: t('inputDevice') });
	present(selectDevice, { name: t('inputDevice') });
	present(setChannelMode, { name: t('channelMode') });
	present(prickEars, { name: t('prickEars'), shortName: t('prickEarsShort'), weight: weight.primary, ...icon('🐰') });
	present(foldEars, { name: t('foldEars'), shortName: t('foldEarsShort'), ...icon('🐶') });
	present(foldAllEars, { name: t('foldEars') });
	present(resumePlayback, { name: t('tapToPlay'), ...icon('ti ti-player-play') });
	present(setVolume, { name: t('_fields.setVolume') });
	present(stopAsModerator, { name: t('stopAsModerator'), weight: weight.danger, ...icon('ti ti-microphone-off') });
	present(setReminder, { name: t('_fields.setReminder') });
	present(setReminderInterval, { name: t('_fields.setReminderInterval') });
	present(setStatusNotification, { name: t('_fields.setStatusNotification') });

	//#endregion
});
