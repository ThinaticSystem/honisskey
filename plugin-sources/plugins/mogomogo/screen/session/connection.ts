/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { logWarning } from './errors.js';
import type { MutteringSession, TappingSession } from 'mogomogo/client';

/** 配信と聞き耳に共通する、つながりの様子 */
export type Connection = {
	/** 聞いている人数 */
	listeners: number;
	/** 切れたので、つなぎ直している */
	reconnecting: boolean;
	/** 生きている知らせが、サーバーに届いていない（続くと終わる） */
	unreachable: boolean;
};

export const CONNECTED: Readonly<Connection> = { listeners: 0, reconnecting: false, unreachable: false };

/** セッションの知らせを、画面の状態に映す */
export function followConnection(session: MutteringSession | TappingSession, state: Connection, what: string): void {
	state.listeners = session.tappersCount;

	// どちらのクラスも、ここで使う知らせは同じ（型の上では、まとめて呼べない）
	const events = session as MutteringSession;
	events.on('tappersCount', count => {
		state.listeners = count;
	});
	events.on('backendReachable', (reachable, error) => {
		state.unreachable = !reachable;
		if (!reachable) logWarning(`The keep-alive of ${what} failed. Retrying`, error);
	});
	events.on('reconnecting', () => {
		state.reconnecting = true;
		logWarning(`The connection of ${what} was lost. Reconnecting`);
	});
	events.on('reconnected', () => {
		state.reconnecting = false;
	});
}
