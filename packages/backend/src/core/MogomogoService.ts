/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pathToFileURL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { isMogomogoNotFoundError, isMogomogoSessionNotFoundError, Mogomogo } from 'mogomogo';
import { CfRealtimeWebRtcServerProvider } from 'mogomogo/cf-realtime';
import { RedisStorageProvider } from 'mogomogo/redis';
import { DI } from '@/di-symbols.js';
import type { Config, MogomogoConfig } from '@/config.js';
import { bindThis } from '@/decorators.js';
import type { MiUser } from '@/models/User.js';
import type { MiMeta } from '@/models/Meta.js';
import type Logger from '@/logger.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { ModerationLogService } from '@/core/ModerationLogService.js';
import { RoleService } from '@/core/RoleService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { WebRtcServerProvider, WebRtcServerProviderError } from 'mogomogo';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

const CLEANUP_INTERVAL_MS = 1000 * 30;

export class MogomogoDisabledError extends Error {
	constructor() {
		super('Mogomogo is not configured');
		this.name = 'MogomogoDisabledError';
	}
}

export class MogomogoNotMogomogoingError extends Error {
	constructor() {
		super('The user is not mogomogo-ing');
		this.name = 'MogomogoNotMogomogoingError';
	}
}

export class MogomogoNoSuchListenSessionError extends Error {
	constructor() {
		super('No such listen session');
		this.name = 'MogomogoNoSuchListenSessionError';
	}
}

/** ロールのポリシーで、モゴモゴすること（または聞くこと）が許されていない */
export class MogomogoNotAllowedError extends Error {
	constructor() {
		super('Mogomogo is not allowed for this user');
		this.name = 'MogomogoNotAllowedError';
	}
}

/** 別のタブや端末でモゴモゴを始め直した */
export class MogomogoReplacedError extends Error {
	constructor(options?: ErrorOptions) {
		super('The mogomogo was started again elsewhere', options);
		this.name = 'MogomogoReplacedError';
	}
}

/** 通話サーバー（SFU）が使えない。詳しいことはログに出し、クライアントには種類だけ返す */
export class MogomogoUnavailableError extends Error {
	constructor(options?: ErrorOptions) {
		super('The WebRTC server of mogomogo is not available', options);
		this.name = 'MogomogoUnavailableError';
	}
}

/**
 * モゴモゴ: ユーザーが音声をリアルタイムで共有し（モゴモゴする）、ほかのユーザーが匿名で聞く（聞き耳を立てる）機能
 *
 * 通話の中身（SFU とのやりとり、セッションの状態の保存、人数の集計）は mogomogo ライブラリが持つ。
 * ここで決めるのは Misskey 側の事情だけ:
 *
 * - どの SFU アダプターを使うか（設定ファイル）と、状態を Redis に置くこと
 * - モゴモゴはユーザー1人につき1つ（ライブラリのキー = ユーザーID）
 * - ブロックされている人には、モゴモゴしていないように見せる
 * - ロールのポリシーで、モゴモゴできる人・聞くだけの人・使えない人を分ける（変わったら次のキープアライブで止める）
 * - 凍結・削除されたらモゴモゴを止める。モデレーターも止められる
 * - 始めた・やめたをストリーミングで知らせる（聞き始めても誰にも知らせず、モゴモゴしている本人に人数だけ知らせる）
 */
@Injectable()
export class MogomogoService implements OnApplicationBootstrap, OnApplicationShutdown {
	private logger: Logger;
	private mogomogo: Mogomogo | null = null;
	private mogomogoConfig: MogomogoConfig | null;
	private cleanupTimer: NodeJS.Timeout | null = null;

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.meta)
		private meta: MiMeta,

		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private userEntityService: UserEntityService,
		private loggerService: LoggerService,
		private roleService: RoleService,
		private moderationLogService: ModerationLogService,
	) {
		this.logger = this.loggerService.getLogger('mogomogo');
		this.mogomogoConfig = this.config.mogomogo;
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		// 設定に不備があっても Misskey は動かし、モゴモゴだけを使えなくする。コントロールパネルでは切り替えられない
		if (this.config.mogomogoConfigError != null) {
			this.logger.error(`Mogomogo is unavailable because of the config: ${this.config.mogomogoConfigError}`);
			return;
		}
		if (this.mogomogoConfig == null) return;

		let webRtcServerProvider: WebRtcServerProvider;
		try {
			webRtcServerProvider = await this.createWebRtcServerProvider(this.mogomogoConfig);
		} catch (err) {
			this.logger.error({ message: 'Mogomogo is unavailable because the WebRTC server provider could not be created', error: err });
			return;
		}

		this.mogomogo = new Mogomogo({
			webRtcServerProvider,
			storageProvider: new RedisStorageProvider({ redis: this.redisClient, keyPrefix: 'mogomogo' }),
			config: {
				sessionTimeout: this.mogomogoConfig.sessionTimeoutSec * 1000,
				// ライブラリが自分で乗り越えた失敗（片付けで SFU が失敗したなど）
				reportError: err => this.logger.warn({ message: `Recovered from a mogomogo error: ${err.message}`, error: err }),
			},
		});

		this.logger.info(`Mogomogo is ready (provider: ${this.mogomogoConfig.provider.type})${this.meta.enableMogomogo ? '' : '. It is turned off in the control panel'}`);
	}

	/**
	 * 途切れたモゴモゴと聞き耳の片付けを始める。本家の常駐（ChartManagementService など）と同じく、
	 * boot/common.ts が、テストでなく MK_NO_DAEMONS も付いていないサーバーのプロセスでだけ呼ぶ
	 */
	@bindThis
	public startCleanup(): void {
		if (this.mogomogo == null || this.cleanupTimer != null) return;

		this.cleanupTimer = setInterval(() => {
			this.cleanUp().catch(err => this.logger.error({ message: 'Failed to clean up mogomogo sessions', error: err }));
		}, CLEANUP_INTERVAL_MS);
		this.cleanupTimer.unref();
	}

	@bindThis
	public onApplicationShutdown(): void {
		if (this.cleanupTimer) clearInterval(this.cleanupTimer);
		this.cleanupTimer = null;
	}

	/**
	 * 凍結・削除されたユーザーのモゴモゴをすぐ止める（UserSuspendService と DeleteAccountService が、処理したプロセスで1回だけ呼ぶ）。
	 * その人の聞き耳は、API がその人を受け付けなくなるのでキープアライブが通らず、片付けで止まる。
	 * ブロックでは何もしない。ブロックされた人の聞き耳は、次のキープアライブで止まる（ブロックされたことをその場で知らせないため）
	 */
	@bindThis
	public async stopBecauseUserGone(userId: MiUser['id']): Promise<void> {
		if (this.mogomogo == null) return;
		try {
			const { wasOpen } = await this.mogomogo.closeMogomogo({ mogomogoKey: userId });
			if (wasOpen) this.publishStopped(userId);
		} catch (err) {
			this.logger.warn({ message: 'Failed to stop the mogomogo of a suspended or deleted user', error: err });
		}
	}

	private async createWebRtcServerProvider(mogomogoConfig: MogomogoConfig): Promise<WebRtcServerProvider> {
		const provider = mogomogoConfig.provider;
		switch (provider.type) {
			case 'cloudflare-realtime':
				return new CfRealtimeWebRtcServerProvider({
					appId: provider.appId,
					apiToken: provider.appToken,
					baseUrl: provider.baseUrl,
				});
			case 'custom': {
				// サーバー管理者が用意したアダプター
				const adapterModule = await import(pathToFileURL(provider.module).href) as {
					createWebRtcServerProvider?: (options: Record<string, unknown>) => WebRtcServerProvider | Promise<WebRtcServerProvider>;
				};
				if (typeof adapterModule.createWebRtcServerProvider !== 'function') {
					throw new Error(`${provider.module} must export createWebRtcServerProvider(options)`);
				}
				return await adapterModule.createWebRtcServerProvider(provider.options);
			}
		}
	}

	/** 設定ファイルで設定されていて、通話サーバーを用意できたか */
	public get isConfigured(): boolean {
		return this.mogomogo != null;
	}

	/** 使えるか（設定ファイルに加えて、コントロールパネルで有効になっている） */
	public get isEnabled(): boolean {
		return this.isConfigured && this.meta.enableMogomogo;
	}

	private get core(): Mogomogo {
		if (this.mogomogo == null || !this.meta.enableMogomogo) throw new MogomogoDisabledError();
		return this.mogomogo;
	}

	/** やめる・畳むときだけは、コントロールパネルで切られたあとも通す（通話サーバーのセッションを残さないため） */
	private get coreForStopping(): Mogomogo {
		if (this.mogomogo == null) throw new MogomogoDisabledError();
		return this.mogomogo;
	}

	@bindThis
	public getClientConfig() {
		return {
			iceServers: this.mogomogoConfig?.iceServers ?? [],
			maxBitrate: this.mogomogoConfig?.audio.maxBitrate ?? 0,
			keepAliveIntervalSec: Math.max(Math.floor((this.mogomogoConfig?.sessionTimeoutSec ?? 60) / 3), 3),
		};
	}

	/** ロールのポリシーから、モゴモゴできるか・聞けるか */
	@bindThis
	public async getAvailability(userId: MiUser['id']): Promise<{ mogomogo: boolean; listen: boolean; }> {
		const { canMogomogo, canListenMogomogo } = await this.roleService.getUserPolicies(userId);
		return { mogomogo: canMogomogo, listen: canListenMogomogo };
	}

	/**
	 * host が viewer をブロックしているか。ブロックしたときに更新されるキャッシュを見るので、ストリームの接続が持っている一覧（10秒ごとに読み直す）より新しい
	 */
	@bindThis
	public async isBlocked(hostId: MiUser['id'], viewerId: MiUser['id']): Promise<boolean> {
		return (await this.cacheService.userBlockingCache.fetch(hostId)).has(viewerId);
	}

	/**
	 * SFU の失敗を記録し、クライアントに返すエラーにする（SFU の種類や応答の中身は返さない）
	 * @param action 何をしていて失敗したか（ログ用）
	 */
	private sfuUnavailable(action: string, err: WebRtcServerProviderError): MogomogoUnavailableError {
		// details はアダプターごとの中身（Cloudflare なら HTTP のステータスやエラーコード）
		this.logger.error({
			message: `The WebRTC server failed to ${action} (${err.operation ?? 'unknown operation'})`,
			attributes: { operation: err.operation, details: err.details },
			error: err,
		});
		return new MogomogoUnavailableError({ cause: err });
	}

	private publishStopped(hostId: MiUser['id']): void {
		this.globalEventService.publishMogomogoingUsersStream('stopped', { userId: hostId });
	}

	//#region モゴモゴする

	/**
	 * モゴモゴを始める。同じ人が既にモゴモゴしていれば（別のタブなど）そちらは止める
	 * @throws {MogomogoNotAllowedError} ロールのポリシーで許されていない
	 * @throws {MogomogoUnavailableError} SFU が使えない
	 */
	@bindThis
	public async start(user: MiUser, fromBrowser: { sdp: string; tracks: { trackName: string; mid: string; }[]; }) {
		if (!(await this.getAvailability(user.id)).mogomogo) throw new MogomogoNotAllowedError();

		let opened;
		try {
			opened = await this.core.openMogomogo({
				mogomogoKey: user.id,
				fromBrowser: { sessionDescription: { sdp: fromBrowser.sdp }, tracks: fromBrowser.tracks },
			});
		} catch (err) {
			if (this.core.isWebRtcServerProviderError(err)) throw this.sfuUnavailable('start mogomogo', err);
			throw err;
		}
		const { session, toBrowser } = opened;
		// 受け取る側でブロックなどを見て絞るので、閲覧者によらない形で送る
		this.globalEventService.publishMogomogoingUsersStream('started', await this.userEntityService.pack(user));
		return { sessionId: session.mogomogoSessionId, sessionDescription: toBrowser.sessionDescription };
	}

	/**
	 * モゴモゴのキープアライブ
	 * @returns 聞き耳を立てている人数
	 * @throws {MogomogoNotMogomogoingError} モゴモゴが止まった
	 * @throws {MogomogoReplacedError} 別のタブや端末で始め直された
	 * @throws {MogomogoNotAllowedError} 始めた後にロールのポリシーで許されなくなった（モゴモゴは止める）
	 */
	@bindThis
	public async keepAlive(user: MiUser, sessionId: string): Promise<{ listenersCount: number }> {
		if (!(await this.getAvailability(user.id)).mogomogo) {
			await this.stop(user, sessionId);
			throw new MogomogoNotAllowedError();
		}

		try {
			const { tappersCount } = await this.core.keepMutteringAlive({ mogomogoSessionId: sessionId, mogomogoKey: user.id });
			return { listenersCount: tappersCount };
		} catch (err) {
			if (isMogomogoSessionNotFoundError(err)) {
				throw err.reason === 'replaced' ? new MogomogoReplacedError({ cause: err }) : new MogomogoNotMogomogoingError();
			}
			throw err;
		}
	}

	/** モゴモゴをやめる。sessionId を省くと、どのタブで始めたモゴモゴでも止める */
	@bindThis
	public async stop(user: MiUser, sessionId?: string): Promise<void> {
		if (sessionId == null) {
			const { wasOpen } = await this.coreForStopping.closeMogomogo({ mogomogoKey: user.id });
			if (wasOpen) this.publishStopped(user.id);
			return;
		}

		try {
			// 他人のセッションは止められないようにする
			await this.coreForStopping.keepMutteringAlive({ mogomogoSessionId: sessionId, mogomogoKey: user.id });
			const { closedMogomogoKey } = await this.coreForStopping.stopMuttering({ mogomogoSessionId: sessionId });
			if (closedMogomogoKey != null) this.publishStopped(user.id);
		} catch (err) {
			if (isMogomogoSessionNotFoundError(err)) return;
			this.logger.warn({ message: 'Failed to stop mogomogo', error: err });
		}
	}

	/**
	 * モデレーターがほかの人のモゴモゴを止める。止められた人の画面にはすぐ知らせ、モデレーションログに残す。
	 * 続けて始められないようにするのは、ロールのポリシーで行う
	 * @returns モゴモゴしていたか
	 */
	@bindThis
	public async stopByModerator(user: MiUser, moderator: MiUser): Promise<{ wasMogomogoing: boolean }> {
		const { wasOpen } = await this.core.closeMogomogo({ mogomogoKey: user.id });
		if (!wasOpen) return { wasMogomogoing: false };

		this.publishStopped(user.id);
		this.globalEventService.publishMainStream(user.id, 'mogomogoStoppedByModerator', {});
		await this.moderationLogService.log(moderator, 'stopMogomogo', {
			userId: user.id,
			userUsername: user.username,
			userHost: user.host,
		});
		return { wasMogomogoing: true };
	}

	//#endregion

	//#region 聞き耳を立てる

	/** モゴモゴしている本人にだけ、聞き耳を立てている人数を知らせる（誰かは知らせない） */
	private async publishListenersCount(userId: MiUser['id'], count?: number): Promise<void> {
		const listenersCount = count ?? (await this.core.getMogomogo({ mogomogoKey: userId })).tappersCount;
		this.globalEventService.publishMainStream(userId, 'mogomogoListenersCountUpdated', { listenersCount });
	}

	/**
	 * 聞き始める。モゴモゴしている本人にも誰にも、誰が聞き始めたかは知らせない
	 * @returns 聞くセッションのID（ユーザーとは紐づけない。クライアントだけが知る）
	 * @throws {MogomogoNotMogomogoingError} モゴモゴしていない、またはブロックされている
	 * @throws {MogomogoNotAllowedError} ロールのポリシーで許されていない
	 * @throws {MogomogoUnavailableError} SFU が使えない
	 */
	@bindThis
	public async startListening(listener: MiUser, userId: MiUser['id']) {
		if (!(await this.getAvailability(listener.id)).listen) throw new MogomogoNotAllowedError();
		if (listener.id === userId) throw new MogomogoNotMogomogoingError();
		if (await this.isBlocked(userId, listener.id)) throw new MogomogoNotMogomogoingError();

		try {
			const { session, toBrowser } = await this.core.tapMogomogo({ mogomogoKey: userId });
			this.publishListenersCount(userId).catch(err => this.logger.warn({ message: 'Failed to publish the listeners count', error: err }));
			return {
				sessionId: session.mogomogoSessionId,
				tracks: toBrowser.tracks.map(({ mid }) => ({ mid })),
				requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
				sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
			};
		} catch (err) {
			if (isMogomogoNotFoundError(err)) throw new MogomogoNotMogomogoingError();
			if (this.core.isWebRtcServerProviderError(err)) throw this.sfuUnavailable('start listening', err);
			throw err;
		}
	}

	/**
	 * 聞くセッションの SDP の answer を SFU に渡す
	 * @throws {MogomogoNoSuchListenSessionError}
	 * @throws {MogomogoUnavailableError} SFU が使えない
	 */
	@bindThis
	public async renegotiateListening(sessionId: string, sdp: string): Promise<void> {
		try {
			await this.core.renegotiateTapperSession({ mogomogoSessionId: sessionId, sessionDescription: { sdp } });
		} catch (err) {
			if (isMogomogoSessionNotFoundError(err)) throw new MogomogoNoSuchListenSessionError();
			if (this.core.isWebRtcServerProviderError(err)) throw this.sfuUnavailable('renegotiate listening', err);
			throw err;
		}
	}

	/**
	 * 聞いている側のキープアライブ。聞き始めた後にブロックされていたら、ここで止める（やめたのと同じに見せる）
	 * @returns まだモゴモゴしているかと、聞き耳を立てている人数
	 * @throws {MogomogoNoSuchListenSessionError}
	 * @throws {MogomogoNotAllowedError} 聞き始めた後にロールのポリシーで許されなくなった（聞くのは止める）
	 */
	@bindThis
	public async keepListeningAlive(listener: MiUser, sessionId: string): Promise<{ isMogomogoing: boolean; listenersCount: number; }> {
		if (!(await this.getAvailability(listener.id)).listen) {
			await this.stopListening(sessionId);
			throw new MogomogoNotAllowedError();
		}

		try {
			let blockedBy: MiUser['id'] | null = null;
			const { isMuttererActive, tappersCount } = await this.core.keepTappingAlive({
				mogomogoSessionId: sessionId,
				canKeepTapping: async ({ mogomogoKey }) => {
					if (mogomogoKey == null || !(await this.isBlocked(mogomogoKey, listener.id))) return true;
					blockedBy = mogomogoKey;
					return false;
				},
			});
			if (blockedBy != null) this.publishListenersCount(blockedBy).catch(err => this.logger.warn({ message: 'Failed to publish the listeners count', error: err }));
			return { isMogomogoing: isMuttererActive, listenersCount: tappersCount };
		} catch (err) {
			if (isMogomogoSessionNotFoundError(err)) throw new MogomogoNoSuchListenSessionError();
			throw err;
		}
	}

	@bindThis
	public async stopListening(sessionId: string): Promise<void> {
		try {
			const { mogomogoKey, tappersCount } = await this.coreForStopping.stopTapping({ mogomogoSessionId: sessionId });
			if (mogomogoKey != null) this.publishListenersCount(mogomogoKey, tappersCount).catch(err => this.logger.warn({ message: 'Failed to publish the listeners count', error: err }));
		} catch (err) {
			if (isMogomogoSessionNotFoundError(err)) return;
			this.logger.warn({ message: 'Failed to stop listening', error: err });
		}
	}

	//#endregion

	/**
	 * ブロックを解除された人に、ブロックしていた人がモゴモゴしているなら知らせる（読み込み直さなくても一覧・🎶・KT に出るように）。
	 * ブロックしている間は始めたことが流れないので、解除したときに流し直す
	 */
	@bindThis
	public async showToUnblocked(blocker: MiUser, blockee: MiUser): Promise<void> {
		if (!this.isEnabled || !this.userEntityService.isLocalUser(blockee)) return;
		if (!(await this.core.getMogomogo({ mogomogoKey: blocker.id })).isOpen) return;
		this.globalEventService.publishMogomogoingUsersStream('startedForUser', {
			userId: blockee.id,
			user: await this.userEntityService.pack(blocker),
		});
	}

	/** モゴモゴしているか（ブロックされている人には、していないように見せる） */
	@bindThis
	public async isMogomogoing(userId: MiUser['id'], viewer: MiUser | null): Promise<boolean> {
		if (!this.isEnabled) return false;
		if (viewer != null && await this.isBlocked(userId, viewer.id)) return false;
		return (await this.core.getMogomogo({ mogomogoKey: userId })).isOpen;
	}

	/** モゴモゴしているユーザーのID（最近始めた順） */
	@bindThis
	public async getMogomogoingUserIds(limit = 100): Promise<MiUser['id'][]> {
		if (!this.isEnabled) return [];
		return await this.core.listOpenMogomogos({ limit });
	}

	/** キープアライブが途絶えたモゴモゴを止めて知らせる（Redis のロックで1プロセスだけが行う） */
	@bindThis
	private async cleanUp(): Promise<void> {
		// コントロールパネルで切ったあとも、残ったセッションは片付ける
		if (this.mogomogo == null) return;
		const { closedMogomogoKeys } = await this.mogomogo.cleanUpOutdatedSessions();
		for (const hostId of closedMogomogoKeys) this.publishStopped(hostId);
	}
}
