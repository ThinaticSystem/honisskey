/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { ref, shallowReactive, shallowRef } from 'vue';
import { logWarning } from './errors.js';
import type * as Misskey from 'misskey-js';
import type { Host } from 'honiplug-kit';

export type UserLite = Misskey.entities.UserLite;

type Change = (users: UserLite[]) => UserLite[];

export const nameOf = (user: UserLite): string => user.name || user.username;

/** モゴモゴしている人の一覧。初めに取り、あとはストリームの知らせで直す。ストリームが切れている間は、時々取り直す */
export function createBroadcasters(api: Host['api']) {
	/** 新しく始めた順。自分を含む */
	const users = shallowRef<UserLite[]>([]);
	const fetched = ref(false);
	/** 一覧に出ない人（ミュートしている人）のうち、調べてモゴモゴしていると分かった人 */
	const lookedUp = shallowReactive(new Map<string, UserLite>());

	/** none は、まだつながっていないか、リアルタイムモードを切っている */
	let stream: 'none' | 'connected' | 'broken' = 'none';
	/** 取れていないか、切れている間の知らせを逃した */
	let stale = true;
	/** 取っている間に届いた変化。取った一覧に、後から当てる */
	let changes: Change[] = [];
	let loading: Promise<void> | null = null;
	/** 取っている間に、もう1度取ることになった */
	let again = false;
	let failing = false;

	async function fetchUsers(): Promise<void> {
		try {
			do {
				again = false;
				changes = [];
				const answer: UserLite[] = await api('mogomogo/users', { limit: 100 });
				users.value = changes.reduce((list, change) => change(list), answer);
				fetched.value = true;
			} while (again);

			stale = stream === 'broken';
			failing = false;
		} catch (error) {
			stale = true;
			if (!failing) logWarning('Could not read who is mogomogo-ing. Reading again later', error);
			failing = true;
		} finally {
			loading = null;
		}
	}

	/** 取っている間なら、それを待つ */
	const load = (): Promise<void> => (loading ??= fetchUsers());

	function reload(): Promise<void> {
		again = true;
		return load();
	}

	function apply(change: Change): void {
		changes.push(change);
		users.value = change(users.value);
	}

	const has = (userId: string): boolean => users.value.some(user => user.id === userId) || lookedUp.has(userId);

	return {
		users,
		fetched,
		lookedUp,
		load,
		reload,
		has,

		find: (userId: string): UserLite | undefined => users.value.find(user => user.id === userId) ?? lookedUp.get(userId),

		started(user: UserLite): void {
			apply(list => [user, ...list.filter(other => other.id !== user.id)]);
		},

		stopped(userId: string): void {
			lookedUp.delete(userId);
			apply(list => list.filter(user => user.id !== userId));
		},

		connected(): void {
			const missed = stream === 'broken';
			stream = 'connected';
			if (missed) reload();
			else if (stale) load();
		},

		disconnected(): void {
			stream = 'broken';
			stale = true;
		},

		/** ストリームで追えていない時だけ、取り直す（定期に呼ぶ） */
		poll(): void {
			if (stale || stream !== 'connected') load();
		},

		/** ミュートしている人がモゴモゴしているかを調べる。一覧には出ないが、プロフィールからは聞ける */
		async lookUp(user: UserLite & { isMuted?: boolean }): Promise<void> {
			if (!user.isMuted || users.value.some(other => other.id === user.id)) return;

			try {
				const { isMogomogoing } = await api('mogomogo/show', { userId: user.id });
				if (isMogomogoing) lookedUp.set(user.id, user);
				else lookedUp.delete(user.id);
			} catch (error) {
				logWarning('Could not look up a muted user', error);
			}
		},
	};
}

export type Broadcasters = ReturnType<typeof createBroadcasters>;
