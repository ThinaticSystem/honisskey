/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * モゴモゴしているユーザー（一覧と、その人がモゴモゴしているか）。
 * 一覧は起動時（とストリームにつなぎ直したとき）に取り、あとはストリームの知らせで更新する
 */

import { computed, onMounted, reactive, ref, shallowRef } from 'vue';
import type * as Misskey from 'misskey-js';
import { mogomogoEnabled } from './config.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

export type MogomogoingUsersEvent =
	| { type: 'started'; user: Misskey.entities.UserLite; }
	| { type: 'stopped'; userId: string; };

/** 一覧に出すユーザー（最近始めた順、自分を含む） */
const users = shallowRef<Misskey.entities.UserLite[]>([]);
const fetched = ref(false);

/** 一覧に出ている人と、一覧に出ない人（ミュートしている人）をプロフィールから調べた結果 */
const userIds = reactive(new Set<string>());
const lookedUpUserIds = reactive(new Set<string>());

/** 自分がこのタブでモゴモゴしているか（ほかのタブや端末の分は、一覧とストリームから分かる） */
const mogomogoingHere = ref(false);

export function isMogomogoing(userId: string): boolean {
	if (userId === $i?.id && mogomogoingHere.value) return true;
	return userIds.has(userId) || lookedUpUserIds.has(userId);
}

/** このタブで自分がモゴモゴを始めた・やめた */
export function setMogomogoingHere(mogomogoing: boolean): void {
	mogomogoingHere.value = mogomogoing;
}

/** 一覧を取り直している間に届いた知らせ（取り直した一覧に後から当てる） */
let eventsDuringFetch: MogomogoingUsersEvent[] | null = null;

/** ストリームの知らせ（始めた・やめた）を一覧に当てる */
export function applyMogomogoingUsersEvent(event: MogomogoingUsersEvent): void {
	eventsDuringFetch?.push(event);
	apply(event);
}

function apply(event: MogomogoingUsersEvent): void {
	if (event.type === 'started') {
		users.value = [event.user, ...users.value.filter(user => user.id !== event.user.id)];
		userIds.add(event.user.id);
	} else {
		removeMogomogoingUser(event.userId);
	}
}

/** モゴモゴをやめた人を一覧から外す */
export function removeMogomogoingUser(userId: string): void {
	users.value = users.value.filter(user => user.id !== userId);
	userIds.delete(userId);
	lookedUpUserIds.delete(userId);
}

async function fetchUsers(): Promise<void> {
	eventsDuringFetch = [];
	try {
		const res = await misskeyApi('mogomogo/users', { limit: 100 });
		users.value = res;
		fetched.value = true;
		userIds.clear();
		for (const user of res) userIds.add(user.id);
		for (const event of eventsDuringFetch) apply(event);
	} finally {
		eventsDuringFetch = null;
	}
}

let fetching: Promise<void> | null = null;

/** 一覧を取り直す。取得中なら同じ取得を待つ（一覧を出す部品がいくつあっても通信は1回） */
export function fetchMogomogoingUsers(): Promise<void> {
	fetching ??= fetchUsers().finally(() => {
		fetching = null;
	});
	return fetching;
}

/**
 * モゴモゴしている（自分以外の）ユーザーの一覧。ページとウィジェットで使う。
 * 一覧はストリームの知らせで更新するので、部品を置いても通信は増えない
 */
export function useMogomogoingUsers() {
	onMounted(() => {
		if (!fetched.value) fetchMogomogoingUsers().catch(() => {});
	});
	return {
		users: computed(() => users.value.filter(user => user.id !== $i?.id)),
		fetched: computed(() => fetched.value),
	};
}

/**
 * 一覧に出ない人（ミュートしている人）がモゴモゴしているかを調べる。プロフィールからは聞けるようにするため。
 * ミュートしている人が始めたことはストリームで届かないので、開いたときに調べる（やめたことは届く）
 */
export async function lookUpMogomogoing(user: Misskey.entities.UserDetailed): Promise<void> {
	if (!user.isMuted || !mogomogoEnabled.value || userIds.has(user.id)) return;
	const { isMogomogoing: mogomogoing } = await misskeyApi('mogomogo/show', { userId: user.id });
	if (mogomogoing) lookedUpUserIds.add(user.id);
	else lookedUpUserIds.delete(user.id);
}

/** モデレーターが、ほかの人のモゴモゴを止める */
export async function stopMogomogoAsModerator(user: Misskey.entities.UserLite): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.ts._mogomogo.stopAsModeratorConfirm });
	if (canceled) return;
	await os.apiWithDialog('admin/mogomogo/stop', { userId: user.id });
	removeMogomogoingUser(user.id);
}
