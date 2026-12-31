/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { announce } from 'honiplug-kit';
import { TappingSession } from 'mogomogo/client';
import { showNotice } from '../notice.js';
import { nameOf } from './broadcasters.js';
import { CONNECTED, followConnection } from './connection.js';
import { apiErrorCode, errorText, logError, logWarning } from './errors.js';
import { listenTransport } from './transport.js';
import type { SessionEndReason } from 'mogomogo/client';
import type { Host } from 'honiplug-kit';
import type { UserLite } from './broadcasters.js';
import type { Changes } from './changes.js';
import type { Connection } from './connection.js';
import type { ConfigLoader } from './transport.js';

/** 聞き耳を立てている相手 */
export type Ear = Connection & {
	user: UserLite;
	/** null の間は、つないでいる途中 */
	session: TappingSession | null;
	/** つないでいる途中にやめるための物 */
	controller: AbortController;
	volume: number;
	/** ブラウザーが自動再生を止めていて、利用者の操作が要る */
	blocked: boolean;
};

/** 失敗しても、ふつうに起きるもの */
const EXPECTED_ERRORS = ['NOT_MOGOMOGOING', 'MOGOMOGO_LISTEN_NOT_ALLOWED'];

const ignoreUnheardStop = (error: unknown): void => logWarning('Could not tell the server that listening has ended', error);

/**
 * 聞き耳を立てる・畳む。複数の人を同時に聞ける
 * @param options.gone 相手がやめていた
 */
export function createListening({ host, changes: { tell, watched }, loadConfig, gone }: {
	host: Host;
	changes: Changes;
	loadConfig: ConfigLoader;
	gone: (userId: string) => void;
}) {
	const { t } = host;

	/** 相手の id から。聞き始めた順 */
	const ears = new Map<string, Ear>();

	function put(ear: Ear): void {
		ears.set(ear.user.id, ear);
		tell();
	}

	function remove(ear: Ear): void {
		ears.delete(ear.user.id);
		tell();
	}

	/** 聞くのをやめる。サーバーに届かなくても、時間切れで閉じる */
	async function release(ear: Ear): Promise<void> {
		remove(ear);
		ear.controller.abort();
		await ear.session?.stop().catch(ignoreUnheardStop);
	}

	/** 自分で畳んだのではない終わりの文 */
	function endText(user: UserLite, reason: Exclude<SessionEndReason, 'stopped'>): string {
		switch (reason) {
			case 'sessionLost': case 'replaced': return t('endedBy', { name: nameOf(user) });
			case 'rejected': return t('_errors.listenNotAllowed');
			case 'backendUnreachable': return `${nameOf(user)}: ${t('earsFoldedBackendUnreachable')}`;
			case 'connectionFailed': return `${nameOf(user)}: ${t('connectionFailed')}`;
		}
	}

	function follow(ear: Ear, session: TappingSession): void {
		followConnection(session, ear, `the ears to ${ear.user.id}`);
		ear.blocked = session.playbackBlocked;

		session.on('playbackBlocked', blocked => {
			ear.blocked = blocked;
		});
		session.on('end', (reason, error) => {
			if (reason === 'stopped' || ears.get(ear.user.id) !== ear) return;

			remove(ear);
			if (error != null) logError(`keep the ears to ${ear.user.id} (${reason})`, error);
			if (reason === 'sessionLost') gone(ear.user.id);
			showNotice(host, endText(ear.user, reason));
		});
	}

	async function listen(user: UserLite, volume = 1): Promise<void> {
		if (ears.has(user.id)) return;

		const ear: Ear = watched({ ...CONNECTED, user, session: null, controller: new AbortController(), volume, blocked: false });
		put(ear);

		try {
			const { session: options } = await loadConfig();
			const session = await TappingSession.start({
				transport: listenTransport(host.api, user.id),
				volume,
				signal: ear.controller.signal,
				...options,
			});

			// 再生を始めている間に畳んだ分は、ライブラリは止めない
			if (ear.controller.signal.aborted) return void session.stop().catch(ignoreUnheardStop);

			// つないでいる間に動かした分
			session.volume = ear.volume;
			ear.session = session;
			follow(ear, session);
		} catch (error) {
			// つないでいる間に畳んだ
			if (ear.controller.signal.aborted) return;

			remove(ear);
			const code = apiErrorCode(error);
			if (code != null && EXPECTED_ERRORS.includes(code)) logWarning(`Could not prick ears to ${user.id} (${code})`);
			else logError('prick ears', error);
			if (code === 'NOT_MOGOMOGOING') gone(user.id);
			throw error;
		}

		host.claimAchievement('prickEars1');
		announce(t('announcePrickedEars', { name: nameOf(user) }));
	}

	async function fold(userId: string): Promise<void> {
		const ear = ears.get(userId);
		if (ear == null) return;

		announce(t('announceFoldedEars', { name: nameOf(ear.user) }));
		await release(ear);
	}

	return {
		ears,
		listen,
		fold,

		async foldAll(): Promise<void> {
			await Promise.all([...ears.keys()].map(fold));
		},

		/** ブラウザーに止められている再生を、全部始め直す（利用者の操作の中で呼ぶ） */
		async resume(): Promise<void> {
			await Promise.all([...ears.values()].map(ear => ear.session?.resume()));
		},

		setVolume(userId: string, volume: number): void {
			const ear = ears.get(userId);
			if (ear == null) return;

			ear.volume = volume;
			if (ear.session != null) ear.session.volume = volume;
		},

		/** 相手がやめた（ストリームの知らせ）。次の生きている知らせを待たずに畳む */
		broadcastEnded(userId: string): void {
			const ear = ears.get(userId);
			if (ear == null) return;

			release(ear);
			showNotice(host, endText(ear.user, 'sessionLost'));
		},

		/** 相手が別のタブや端末で始め直した。同じ音量で、新しい方を聞き直す */
		broadcastRestarted(user: UserLite): void {
			const ear = ears.get(user.id);
			// つないでいる途中なら、始め直した後の方につながる
			if (ear?.session == null) return;

			release(ear);
			listen(user, ear.volume).catch(error => {
				showNotice(host, `${nameOf(user)}: ${errorText(t, error)}`);
			});
		},
	};
}

export type Listening = ReturnType<typeof createListening>;
