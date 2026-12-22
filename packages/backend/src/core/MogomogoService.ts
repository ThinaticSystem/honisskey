/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pathToFileURL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { Mogomogo, MogomogoRoomNotFoundError, MogomogoSessionNotFoundError } from 'mogomogo';
import { CfRealtimeWebRtcServerProvider } from 'mogomogo/cf-realtime';
import { RedisStorageProvider } from 'mogomogo/redis';
import { DI } from '@/di-symbols.js';
import type { Config, MogomogoConfig } from '@/config.js';
import { bindThis } from '@/decorators.js';
import type { MiUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { UserEntityService } from '@/core/entities/UserEntityService.js';
import type { WebRtcServerProvider } from 'mogomogo';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

const CLEANUP_INTERVAL_MS = 1000 * 30;

export class MogomogoDisabledError extends Error {
	constructor() {
		super('Mogomogo is not configured');
		this.name = 'MogomogoDisabledError';
	}
}

export class MogomogoNoSuchRoomError extends Error {
	constructor() {
		super('No such room');
		this.name = 'MogomogoNoSuchRoomError';
	}
}

export class MogomogoNoSuchListenerSessionError extends Error {
	constructor() {
		super('No such listener session');
		this.name = 'MogomogoNoSuchListenerSessionError';
	}
}

/**
 * モゴモゴ: ユーザーが自分の部屋を開いて音声を配信し、他のユーザーが匿名で聴く機能
 *
 * 通話の中身（SFU とのやりとり、セッションと部屋の状態の保存、人数の集計）は mogomogo ライブラリが持つ。
 * ここで決めるのは Misskey 側の事情だけ:
 *
 * - どの SFU アダプターを使うか（設定ファイル）と、状態を Redis に置くこと
 * - 部屋はユーザー1人につき1つ（部屋のキー = ユーザーID）
 * - ブロックされている人には部屋が無いように見せる
 * - 部屋の開閉をストリーミングで知らせる（聴き始めても通知はしない）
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

		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private userEntityService: UserEntityService,
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('mogomogo');
		this.mogomogoConfig = this.config.mogomogo;
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		if (this.mogomogoConfig == null) return;

		this.mogomogo = new Mogomogo({
			webRtcServerProvider: await this.createWebRtcServerProvider(this.mogomogoConfig),
			storageProvider: new RedisStorageProvider({ redis: this.redisClient, keyPrefix: 'mogomogo' }),
			config: {
				sessionTimeout: this.mogomogoConfig.sessionTimeoutSec * 1000,
			},
		});

		this.cleanupTimer = setInterval(() => {
			this.cleanUp().catch(err => this.logger.error('Failed to clean up mogomogo sessions', { error: err }));
		}, CLEANUP_INTERVAL_MS);
		this.cleanupTimer.unref();

		this.logger.info(`Mogomogo is enabled (provider: ${this.mogomogoConfig.provider.type})`);
	}

	@bindThis
	public onApplicationShutdown(): void {
		if (this.cleanupTimer) clearInterval(this.cleanupTimer);
		this.cleanupTimer = null;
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

	public get isEnabled(): boolean {
		return this.mogomogoConfig != null;
	}

	private get core(): Mogomogo {
		if (this.mogomogo == null) throw new MogomogoDisabledError();
		return this.mogomogo;
	}

	@bindThis
	public getClientConfig() {
		return {
			enabled: this.isEnabled,
			iceServers: this.mogomogoConfig?.iceServers ?? [],
			maxBitrate: this.mogomogoConfig?.audio.maxBitrate ?? 0,
			keepAliveIntervalSec: Math.max(Math.floor((this.mogomogoConfig?.sessionTimeoutSec ?? 60) / 3), 3),
		};
	}

	private async isBlocked(hostId: MiUser['id'], viewerId: MiUser['id']): Promise<boolean> {
		return (await this.cacheService.userBlockingCache.fetch(hostId)).has(viewerId);
	}

	private publishStopped(hostId: MiUser['id']): void {
		this.globalEventService.publishMogomogoingUsersStream('stopped', { userId: hostId });
	}

	//#region Host

	/** 部屋を開いて配信を始める。同じ人が既に開いている部屋（別のタブなど）は閉じる */
	@bindThis
	public async openRoom(host: MiUser, fromBrowser: { sdp: string; tracks: { trackName: string; mid: string; }[]; }) {
		const { session, toBrowser } = await this.core.openRoom({
			roomKey: host.id,
			fromBrowser: { sessionDescription: { sdp: fromBrowser.sdp }, tracks: fromBrowser.tracks },
		});
		// 受け取る側でブロックなどを見て絞るので、閲覧者によらない形で送る
		this.globalEventService.publishMogomogoingUsersStream('started', await this.userEntityService.pack(host));
		return { hostSessionId: session.mogomogoSessionId, sessionDescription: toBrowser.sessionDescription };
	}

	/**
	 * ホストのキープアライブ
	 * @returns 聴いている人数
	 * @throws {MogomogoNoSuchRoomError} 部屋が閉じた、または別のタブで開き直された
	 */
	@bindThis
	public async keepRoomAlive(host: MiUser, hostSessionId: string): Promise<{ listenersCount: number }> {
		try {
			const { tappersCount } = await this.core.keepMutteringAlive({ mogomogoSessionId: hostSessionId, roomKey: host.id });
			return { listenersCount: tappersCount };
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) throw new MogomogoNoSuchRoomError();
			throw err;
		}
	}

	/** 部屋を閉じる。hostSessionId を省くと、どのタブで開いた部屋でも閉じる */
	@bindThis
	public async closeRoom(host: MiUser, hostSessionId?: string): Promise<void> {
		if (hostSessionId == null) {
			const { wasOpen } = await this.core.closeRoom({ roomKey: host.id });
			if (wasOpen) this.publishStopped(host.id);
			return;
		}

		try {
			// 他人のセッションは閉じられないようにする
			await this.core.keepMutteringAlive({ mogomogoSessionId: hostSessionId, roomKey: host.id });
			const { closedRoomKey } = await this.core.stopMuttering({ mogomogoSessionId: hostSessionId });
			if (closedRoomKey != null) this.publishStopped(host.id);
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) return;
			this.logger.warn('Failed to close a room', { error: err });
		}
	}

	//#endregion

	//#region Listener

	/**
	 * 部屋に入って聴き始める。ホストにも誰にも通知しない
	 * @returns 聴取セッションID（ユーザーとは紐づけない。クライアントだけが知る）
	 * @throws {MogomogoNoSuchRoomError} 部屋が無い、またはホストにブロックされている
	 */
	@bindThis
	public async joinRoom(listener: MiUser, hostId: MiUser['id']) {
		if (listener.id === hostId) throw new MogomogoNoSuchRoomError();
		if (await this.isBlocked(hostId, listener.id)) throw new MogomogoNoSuchRoomError();

		try {
			const { session, toBrowser } = await this.core.joinRoom({ roomKey: hostId });
			return {
				listenerSessionId: session.mogomogoSessionId,
				tracks: toBrowser.tracks.map(({ mid }) => ({ mid })),
				requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
				sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
			};
		} catch (err) {
			if (err instanceof MogomogoRoomNotFoundError) throw new MogomogoNoSuchRoomError();
			throw err;
		}
	}

	@bindThis
	public async renegotiateListener(listenerSessionId: string, sdp: string): Promise<void> {
		try {
			await this.core.renegotiateTapperSession({ mogomogoSessionId: listenerSessionId, sessionDescription: { sdp } });
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) throw new MogomogoNoSuchListenerSessionError();
			throw err;
		}
	}

	/**
	 * 聴取者のキープアライブ
	 * @returns 部屋がまだ開いているかと、聴いている人数
	 */
	@bindThis
	public async keepListenerAlive(listenerSessionId: string): Promise<{ isRoomOpen: boolean; listenersCount: number; }> {
		try {
			const { isMuttererActive, tappersCount } = await this.core.keepTappingAlive({ mogomogoSessionId: listenerSessionId });
			return { isRoomOpen: isMuttererActive, listenersCount: tappersCount };
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) throw new MogomogoNoSuchListenerSessionError();
			throw err;
		}
	}

	@bindThis
	public async leaveRoom(listenerSessionId: string): Promise<void> {
		try {
			await this.core.stopTapping({ mogomogoSessionId: listenerSessionId });
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) return;
			this.logger.warn('Failed to close the tracks of a listener', { error: err });
		}
	}

	//#endregion

	//#region Public state

	/** 部屋の状態。誰が聴いているかは返さない */
	@bindThis
	public async getRoom(hostId: MiUser['id'], viewerId: MiUser['id'] | null): Promise<{ isOpen: boolean; listenersCount: number; }> {
		if (!this.isEnabled) return { isOpen: false, listenersCount: 0 };
		if (viewerId != null && viewerId !== hostId && await this.isBlocked(hostId, viewerId)) {
			return { isOpen: false, listenersCount: 0 };
		}

		const { isOpen, tappersCount } = await this.core.getRoom({ roomKey: hostId });
		return { isOpen, listenersCount: tappersCount };
	}

	/** 部屋を開いているユーザーのID（最近の順） */
	@bindThis
	public async getOpenRoomHostIds(limit = 100): Promise<MiUser['id'][]> {
		if (!this.isEnabled) return [];
		return await this.core.listOpenRooms({ limit });
	}

	//#endregion

	/** キープアライブが途絶えた部屋を閉じて知らせる（Redis のロックで1プロセスだけが行う） */
	@bindThis
	private async cleanUp(): Promise<void> {
		const { closedRoomKeys } = await this.core.cleanUpOutdatedSessions();
		for (const hostId of closedRoomKeys) this.publishStopped(hostId);
	}
}
