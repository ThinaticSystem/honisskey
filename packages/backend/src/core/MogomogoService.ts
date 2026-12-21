/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { pathToFileURL } from 'node:url';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { Mogomogo, MogomogoSessionNotFoundError } from 'mogomogo';
import { CfRealtimeWebRtcServerProvider } from 'mogomogo/cf-realtime';
import type { WebRtcServerProvider } from 'mogomogo';
import { DI } from '@/di-symbols.js';
import type { Config, MogomogoConfig } from '@/config.js';
import { bindThis } from '@/decorators.js';
import type { MiUser } from '@/models/User.js';
import type Logger from '@/logger.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { LoggerService } from '@/core/LoggerService.js';
import { RedisMogomogoStorageProvider } from './mogomogo/RedisMogomogoStorageProvider.js';
import type { OnApplicationBootstrap, OnApplicationShutdown } from '@nestjs/common';

const KEY_PREFIX = 'mogomogo';
/** ルーム一覧 (sorted set, member: ホストのユーザーID, score: 最終キープアライブ時刻) */
const ROOMS_KEY = `${KEY_PREFIX}:rooms`;
const roomKey = (hostId: MiUser['id']) => `${KEY_PREFIX}:room:${hostId}`;
const CLEANUP_LOCK_KEY = `${KEY_PREFIX}:cleanupLock`;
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

type SessionDescription = { type: 'offer' | 'answer'; sdp: string; };

/**
 * モゴモゴ: ユーザーが自分の部屋を開いて音声を配信し、他のユーザーが匿名で聴く機能
 *
 * - 部屋はホスト（ユーザー）1人につき1つ
 * - 聴取者のセッションはユーザーと紐づけて保存しない。ホストを含め誰にも、誰が聴いているかは分からず人数だけが分かる
 * - 聴き始めても通知は送らない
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
		private loggerService: LoggerService,
	) {
		this.logger = this.loggerService.getLogger('mogomogo');
		this.mogomogoConfig = this.config.mogomogo;
	}

	@bindThis
	public async onApplicationBootstrap(): Promise<void> {
		if (this.mogomogoConfig == null) return;

		const webRtcServerProvider = await this.createWebRtcServerProvider(this.mogomogoConfig);
		this.mogomogo = new Mogomogo({
			webRtcServerProvider,
			storageProvider: new RedisMogomogoStorageProvider(this.redisClient, KEY_PREFIX),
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

	private get sessionTimeoutMs(): number {
		return (this.mogomogoConfig?.sessionTimeoutSec ?? 60) * 1000;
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

	private async getRoomSessionId(hostId: MiUser['id']): Promise<string | null> {
		return await this.redisClient.get(roomKey(hostId));
	}

	private async refreshRoom(hostId: MiUser['id'], muttererSessionId: string): Promise<void> {
		await this.redisClient.multi()
			.set(roomKey(hostId), muttererSessionId, 'PX', this.sessionTimeoutMs)
			.zadd(ROOMS_KEY, Date.now(), hostId)
			.exec();
	}

	private async forgetRoom(hostId: MiUser['id']): Promise<void> {
		await this.redisClient.multi()
			.del(roomKey(hostId))
			.zrem(ROOMS_KEY, hostId)
			.exec();
		this.globalEventService.publishBroadcastStream('mogomogoEnded', { userId: hostId });
	}

	//#region Host

	/** 部屋を開いて配信を始める。既に開いている部屋は閉じる */
	@bindThis
	public async openRoom(host: MiUser, fromBrowser: { sdp: string; tracks: { trackName: string; mid: string; }[]; }): Promise<{ sessionDescription: SessionDescription }> {
		const core = this.core;

		const existing = await this.getRoomSessionId(host.id);
		if (existing != null) {
			await core.stopMuttering({ mogomogoSessionId: existing }).catch(() => {});
		}

		const result = await core.startMuttering({
			fromBrowser: {
				sessionDescription: { sdp: fromBrowser.sdp },
				tracks: fromBrowser.tracks,
			},
		});
		await this.refreshRoom(host.id, result.session.mogomogoSessionId);
		this.globalEventService.publishBroadcastStream('mogomogoStarted', { userId: host.id });

		return { sessionDescription: result.toBrowser.sessionDescription };
	}

	/**
	 * ホストのキープアライブ
	 * @returns 聴いている人数
	 * @throws {MogomogoNoSuchRoomError}
	 */
	@bindThis
	public async keepRoomAlive(host: MiUser): Promise<{ listenersCount: number }> {
		const core = this.core;
		const sessionId = await this.getRoomSessionId(host.id);
		if (sessionId == null) throw new MogomogoNoSuchRoomError();

		try {
			const { tappersCount } = await core.keepMutteringAlive({ mogomogoSessionId: sessionId });
			await this.refreshRoom(host.id, sessionId);
			return { listenersCount: tappersCount };
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) {
				await this.forgetRoom(host.id);
				throw new MogomogoNoSuchRoomError();
			}
			throw err;
		}
	}

	@bindThis
	public async closeRoom(host: MiUser): Promise<void> {
		const core = this.core;
		const sessionId = await this.getRoomSessionId(host.id);
		if (sessionId == null) return;

		try {
			await core.stopMuttering({ mogomogoSessionId: sessionId });
		} catch (err) {
			if (!(err instanceof MogomogoSessionNotFoundError)) {
				this.logger.warn('Failed to close the tracks of a room', { error: err });
			}
		} finally {
			await this.forgetRoom(host.id);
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
		const core = this.core;
		if (listener.id === hostId) throw new MogomogoNoSuchRoomError();

		// ブロックされている場合は部屋が無いのと同じ扱いにする
		const blocked = (await this.cacheService.userBlockingCache.fetch(hostId)).has(listener.id);
		if (blocked) throw new MogomogoNoSuchRoomError();

		const sessionId = await this.getRoomSessionId(hostId);
		if (sessionId == null) throw new MogomogoNoSuchRoomError();

		try {
			const { session, toBrowser } = await core.startTapping({ muttererMogomogoSessionId: sessionId });
			return {
				listenerSessionId: session.mogomogoSessionId,
				tracks: toBrowser.tracks.map(({ mid }) => ({ mid })),
				requiresImmediateRenegotiation: toBrowser.requiresImmediateRenegotiation,
				sessionDescription: toBrowser.requiresImmediateRenegotiation ? toBrowser.sessionDescription : null,
			};
		} catch (err) {
			if (err instanceof MogomogoSessionNotFoundError) throw new MogomogoNoSuchRoomError();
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

		if (viewerId != null && viewerId !== hostId) {
			const blocked = (await this.cacheService.userBlockingCache.fetch(hostId)).has(viewerId);
			if (blocked) return { isOpen: false, listenersCount: 0 };
		}

		const sessionId = await this.getRoomSessionId(hostId);
		if (sessionId == null || !(await this.core.isMutteringActive({ mogomogoSessionId: sessionId }))) {
			return { isOpen: false, listenersCount: 0 };
		}
		return {
			isOpen: true,
			listenersCount: await this.core.countTappers({ muttererMogomogoSessionId: sessionId }),
		};
	}

	/** 部屋を開いているユーザーのID */
	@bindThis
	public async getOpenRoomHostIds(limit = 100): Promise<MiUser['id'][]> {
		if (!this.isEnabled) return [];
		return await this.redisClient.zrevrangebyscore(ROOMS_KEY, '+inf', Date.now() - this.sessionTimeoutMs, 'LIMIT', 0, limit);
	}

	//#endregion

	/** キープアライブが途絶えた部屋を閉じる（複数プロセスのうち1つだけが行う） */
	@bindThis
	private async cleanUp(): Promise<void> {
		const locked = await this.redisClient.set(CLEANUP_LOCK_KEY, '1', 'PX', CLEANUP_INTERVAL_MS - 1000, 'NX');
		if (locked == null) return;

		const expiredHostIds = await this.redisClient.zrangebyscore(ROOMS_KEY, '-inf', `(${Date.now() - this.sessionTimeoutMs}`);
		for (const hostId of expiredHostIds) {
			await this.redisClient.zrem(ROOMS_KEY, hostId);
			this.globalEventService.publishBroadcastStream('mogomogoEnded', { userId: hostId });
		}

		await this.core.cleanUpOutdatedSessions();
	}
}
