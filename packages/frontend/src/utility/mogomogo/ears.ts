/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * 聞き耳を立てる（KT）・畳む（kt）。
 * 複数の人に同時に聞き耳を立てられる。自分がモゴモゴしている間も聞ける
 * （ハウリングを防ぐため、配信中はヘッドホンで聴くのがおすすめ）
 */

import { reactive } from 'vue';
import { TappingSession } from 'mogomogo/client';
import { apiErrorCode, errorText } from './api.js';
import { loadConfig, sessionOptions } from './config.js';
import { removeMogomogoingUser } from './users.js';
import { announce, notice } from './announce.js';
import { logMogomogoError, logMogomogoWarning } from './logger.js';
import type { SessionEndReason, TappingTransport } from 'mogomogo/client';
import type * as Misskey from 'misskey-js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { claimAchievement } from '@/utility/achievements.js';
import * as os from '@/os.js';
import { i18n } from '@/i18n.js';
import { $i } from '@/i.js';

export type EarsStatus = 'connecting' | 'live';

export type PrickedEar = {
	host: Misskey.entities.UserLite;
	status: EarsStatus;
	listenersCount: number;
	volume: number;
	/** ブラウザの自動再生制限で再生できていない */
	needsUserGesture: boolean;
	/** キープアライブがサーバーに届いている（false: 通信が途切れている。続くと聞き耳が畳まれる） */
	backendReachable: boolean;
	/** 接続が切れたので、つなぎ直している（回線が切り替わったとき、相手が始め直したときなど） */
	reconnecting: boolean;
};

/** 聞き耳を立てている相手（キー: 相手のユーザーID） */
export const prickedEars = reactive(new Map<string, PrickedEar>());

/** 相手ごとの、聞いているセッションか、接続中を止めるためのもの（画面には出さない） */
type Connection =
	| { status: 'connecting'; controller: AbortController; }
	| { status: 'live'; session: TappingSession; };
const connections = new Map<string, Connection>();

/** KT が失敗しても、ふつうに起きるもの（ログは warn にする） */
const EXPECTED_PRICK_EARS_ERRORS = new Set(['NOT_MOGOMOGOING', 'MOGOMOGO_LISTEN_NOT_ALLOWED']);

export function areEarsPricked(hostId: string): boolean {
	return prickedEars.has(hostId);
}

/** 聞き耳を立てている途中（つながるまでは KT / kt のボタンを押せない） */
export function areEarsConnecting(hostId: string): boolean {
	return prickedEars.get(hostId)?.status === 'connecting';
}

/** 聞いているセッションのID（接続中のものは含まない） */
export function tappingSessionIds(): string[] {
	return [...connections.values()].flatMap(c => (c.status === 'live' ? [c.session.mogomogoSessionId] : []));
}

function hostName(host: Misskey.entities.UserLite): string {
	return host.name ?? host.username;
}

/** 聞き耳が勝手に畳まれたときに知らせる文（自分で畳んだときは null） */
function earsFoldedText(host: Misskey.entities.UserLite, reason: SessionEndReason): string | null {
	switch (reason) {
		case 'stopped': return null;
		// 相手がやめた（始め直したときは新しいほうに立て直すので、ここには来ない）
		case 'sessionLost': case 'replaced': return i18n.tsx._mogomogo.endedBy({ name: hostName(host) });
		case 'backendUnreachable': return `${hostName(host)}: ${i18n.ts._mogomogo.earsFoldedBackendUnreachable}`;
		case 'rejected': return i18n.ts._mogomogo._errors.listenNotAllowed;
		case 'connectionFailed': return `${hostName(host)}: ${i18n.ts._mogomogo.connectionFailed}`;
	}
}

function transportFor(hostId: string): TappingTransport {
	return {
		start: async () => {
			const res = await misskeyApi('mogomogo/listen/start', { userId: hostId });
			const common = { mogomogoSessionId: res.sessionId, tracks: res.tracks };
			return res.requiresImmediateRenegotiation && res.sessionDescription != null
				? { ...common, requiresImmediateRenegotiation: true, sessionDescription: res.sessionDescription }
				: { ...common, requiresImmediateRenegotiation: false };
		},
		renegotiate: async ({ mogomogoSessionId, sessionDescription }) => {
			await misskeyApi('mogomogo/listen/renegotiate', { sessionId: mogomogoSessionId, sdp: sessionDescription.sdp });
		},
		keepAlive: async ({ mogomogoSessionId }) => {
			try {
				const { isMogomogoing, listenersCount } = await misskeyApi('mogomogo/listen/keep-alive', { sessionId: mogomogoSessionId });
				return isMogomogoing ? { isActive: true, tappersCount: listenersCount } : { isActive: false };
			} catch (err) {
				switch (apiErrorCode(err)) {
					// コントロールパネルでモゴモゴが切られたときも、相手がやめたのと同じに畳む
					case 'NO_SUCH_LISTEN_SESSION':
					case 'MOGOMOGO_DISABLED':
						return { isActive: false };
					case 'MOGOMOGO_LISTEN_NOT_ALLOWED': return { isActive: false, reason: 'rejected' };
				}
				throw err;
			}
		},
		stop: async ({ mogomogoSessionId }) => {
			await misskeyApi('mogomogo/listen/stop', { sessionId: mogomogoSessionId });
		},
	};
}

/**
 * 聞き耳を立てる（KT）。誰にも知らせない。既に立てていれば何もしない
 * @param opts.volume 音量（立て直すときに前の音量を引き継ぐ）
 */
export async function prickEars(host: Misskey.entities.UserLite, { volume = 1 }: { volume?: number; } = {}): Promise<void> {
	if (!$i) throw new Error('Not signed in');
	if (host.id === $i.id) throw new Error('Cannot listen to your own ears');
	if (connections.has(host.id)) return;

	const connecting: Connection = { status: 'connecting', controller: new AbortController() };
	connections.set(host.id, connecting);
	prickedEars.set(host.id, {
		host,
		status: 'connecting',
		listenersCount: 0,
		volume,
		needsUserGesture: false,
		backendReachable: true,
		reconnecting: false,
	});

	let session: TappingSession;
	try {
		const cfg = await loadConfig();
		session = await TappingSession.start({
			transport: transportFor(host.id),
			volume,
			signal: connecting.controller.signal,
			...sessionOptions(cfg),
		});
	} catch (err) {
		// 接続中に聞き耳を畳んだ
		if (connections.get(host.id) !== connecting) return;
		release(host.id);
		// 相手がもうやめていた・聞き耳を許可されていないは、ふつうに起きる。それ以外は調べるべき失敗
		const code = apiErrorCode(err);
		if (code != null && EXPECTED_PRICK_EARS_ERRORS.has(code)) logMogomogoWarning(`Could not prick ears to ${host.id} (${code})`);
		else logMogomogoError('prick ears', err);
		throw err;
	}
	// 接続し終わる直前に聞き耳を畳んだ（立て直しで別の接続に替わった）
	if (connections.get(host.id) !== connecting) {
		await session.stop().catch(() => {});
		return;
	}
	const live: Connection = { status: 'live', session };
	connections.set(host.id, live);
	listenTo(host, live);

	const ears = prickedEars.get(host.id);
	if (ears) {
		ears.status = 'live';
		ears.listenersCount = session.tappersCount;
		ears.needsUserGesture = session.playbackBlocked;
	}
	claimAchievement('prickEars1');
	announce(i18n.tsx._mogomogo.announcePrickedEars({ name: hostName(host) }));
}

/** セッションの知らせを画面の状態に映す（このセッションが今のものでなくなったら無視する） */
function listenTo(host: Misskey.entities.UserLite, connection: Connection & { status: 'live' }): void {
	const { session } = connection;
	const current = () => (connections.get(host.id) === connection ? prickedEars.get(host.id) : undefined);
	session.on('tappersCount', count => {
		const ears = current();
		if (ears) ears.listenersCount = count;
	});
	session.on('playbackBlocked', blocked => {
		const ears = current();
		if (ears) ears.needsUserGesture = blocked;
	});
	session.on('backendReachable', (reachable, err) => {
		const ears = current();
		if (ears) ears.backendReachable = reachable;
		if (!reachable) logMogomogoWarning(`The keep-alive of the ears to ${host.id} failed. Retrying`, err);
	});
	session.on('reconnecting', () => {
		const ears = current();
		if (ears == null) return;
		ears.reconnecting = true;
		logMogomogoWarning(`The connection of the ears to ${host.id} was lost. Reconnecting`);
	});
	session.on('reconnected', () => {
		const ears = current();
		if (ears) ears.reconnecting = false;
	});
	session.on('end', (reason, err) => {
		const ears = current();
		if (ears == null) return;
		release(host.id);
		if (reason === 'sessionLost') removeMogomogoingUser(host.id);
		if (err) logMogomogoError(`keep the ears to ${host.id} (${reason})`, err);
		const text = earsFoldedText(ears.host, reason);
		if (text != null) notice(text);
	});
}

/**
 * 相手の聞き耳の状態を捨てる。接続中なら止め、聞いていればそのセッションを返す（止めるのは呼ぶ側）
 */
function release(hostId: string): TappingSession | null {
	const connection = connections.get(hostId);
	connections.delete(hostId);
	prickedEars.delete(hostId);
	if (connection?.status === 'connecting') connection.controller.abort();
	return connection?.status === 'live' ? connection.session : null;
}

/** 自動再生が止められていたら、ユーザー操作から呼んで再生する。hostId を省くと全部 */
export async function resumePlayback(hostId?: string): Promise<void> {
	const targets = hostId != null ? [connections.get(hostId)] : [...connections.values()];
	await Promise.all(targets.map(c => (c?.status === 'live' ? c.session.resume() : undefined)));
}

export function setEarsVolume(hostId: string, volume: number): void {
	const ears = prickedEars.get(hostId);
	if (ears) ears.volume = volume;
	const connection = connections.get(hostId);
	if (connection?.status === 'live') connection.session.volume = volume;
}

/** 聞き耳を畳む（kt） */
export async function foldEars(hostId: string): Promise<void> {
	const ears = prickedEars.get(hostId);
	const session = release(hostId);
	if (ears) announce(i18n.tsx._mogomogo.announceFoldedEars({ name: hostName(ears.host) }));
	await session?.stop().catch(() => {});
}

/** 全部の聞き耳を畳む */
export async function foldAllEars(): Promise<void> {
	await Promise.all([...connections.keys()].map(id => foldEars(id)));
}

/** 相手がモゴモゴをやめたので聞き耳を畳み、やめたことを知らせる */
export function foldEarsBecauseStopped(hostId: string): void {
	const ears = prickedEars.get(hostId);
	if (ears == null) return;
	release(hostId)?.stop().catch(() => {});
	notice(i18n.tsx._mogomogo.endedBy({ name: hostName(ears.host) }));
}

/**
 * 聞き耳を立てていた相手が、別のタブや端末でモゴモゴを始め直した。
 * 前のモゴモゴへの聞き耳は畳み、音量を引き継いで新しいほうに立て直す（知らせない）
 */
export function reprickEarsBecauseRestarted(host: Misskey.entities.UserLite): void {
	const ears = prickedEars.get(host.id);
	// 接続中なら、始め直した後のモゴモゴにつながる
	if (ears == null || connections.get(host.id)?.status !== 'live') return;
	release(host.id)?.stop().catch(() => {});
	prickEars(host, { volume: ears.volume }).catch(err => {
		notice(`${hostName(host)}: ${errorText(err)}`);
	});
}

/** KT（聞き耳を立てる）/ kt（聞き耳を畳む）を切り替える。失敗したら知らせる */
export async function toggleEars(host: Misskey.entities.UserLite): Promise<void> {
	if (areEarsPricked(host.id)) {
		await foldEars(host.id);
		return;
	}
	try {
		await prickEars(host);
	} catch (err) {
		// 一覧が古く、もうモゴモゴをやめていた
		if (apiErrorCode(err) === 'NOT_MOGOMOGOING') removeMogomogoingUser(host.id);
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToPrickEars, text: errorText(err) });
	}
}
