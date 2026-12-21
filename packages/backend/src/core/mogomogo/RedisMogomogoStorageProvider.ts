/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type * as Redis from 'ioredis';
import type { MogomogoSessionId, MuttererSession, StorageProvider, TapperSession } from 'mogomogo';

/** 念のためのキーの寿命。実際の有効判定は lastActiveAt で行う */
const KEY_TTL_SEC = 60 * 60 * 24;

type Serialized<T> = { [K in keyof T]: T[K] extends Date ? number : T[K] };

const serializeMutterer = (session: Readonly<MuttererSession> | Parameters<StorageProvider['saveMuttererSession']>[1]): Serialized<MuttererSession> => ({
	webRtcServerSessionId: session.webRtcServerSessionId,
	tracks: session.tracks.map(({ trackName, mid }) => ({ trackName, mid })),
	createdAt: session.createdAt.getTime(),
	lastActiveAt: session.lastActiveAt.getTime(),
});
const deserializeMutterer = (raw: Serialized<MuttererSession>): MuttererSession => ({
	...raw,
	createdAt: new Date(raw.createdAt),
	lastActiveAt: new Date(raw.lastActiveAt),
});
const serializeTapper = (session: Readonly<TapperSession> | Parameters<StorageProvider['saveTapperSession']>[1]): Serialized<TapperSession> => ({
	webRtcServerSessionId: session.webRtcServerSessionId,
	muttererMogomogoSessionId: session.muttererMogomogoSessionId,
	tracks: session.tracks.map(({ mid }) => ({ mid })),
	createdAt: session.createdAt.getTime(),
	lastActiveAt: session.lastActiveAt.getTime(),
});
const deserializeTapper = (raw: Serialized<TapperSession>): TapperSession => ({
	...raw,
	createdAt: new Date(raw.createdAt),
	lastActiveAt: new Date(raw.lastActiveAt),
});

/**
 * mogomogo の StorageProvider を Redis で実装したもの
 *
 * - mutterer / tapper セッションは JSON 文字列として保存する
 * - mutterer ごとの tapper 一覧は sorted set (score: lastActiveAt) で持ち、人数の集計に使う
 *
 * tapper セッションにはユーザーを一切紐づけない（誰が聴いているかはサーバーも保存しない）
 */
export class RedisMogomogoStorageProvider implements StorageProvider {
	constructor(
		private redis: Redis.Redis,
		private keyPrefix = 'mogomogo',
	) {
	}

	private muttererKey(id: MogomogoSessionId) {
		return `${this.keyPrefix}:mutterer:${id}`;
	}

	private tapperKey(id: MogomogoSessionId) {
		return `${this.keyPrefix}:tapper:${id}`;
	}

	private tappersOfKey(muttererId: MogomogoSessionId) {
		return `${this.keyPrefix}:tappersOf:${muttererId}`;
	}

	public async saveMuttererSession(id: MogomogoSessionId, session: Parameters<StorageProvider['saveMuttererSession']>[1]): Promise<void> {
		await this.redis.set(this.muttererKey(id), JSON.stringify(serializeMutterer(session)), 'EX', KEY_TTL_SEC);
	}

	public async loadMuttererSession(id: MogomogoSessionId): Promise<MuttererSession | null> {
		const raw = await this.redis.get(this.muttererKey(id));
		return raw == null ? null : deserializeMutterer(JSON.parse(raw));
	}

	public async touchMuttererSession(id: MogomogoSessionId, lastActiveAt: Date): Promise<void> {
		const session = await this.loadMuttererSession(id);
		if (session == null) return;
		await this.saveMuttererSession(id, { ...session, lastActiveAt });
	}

	public async deleteMuttererSession(id: MogomogoSessionId): Promise<void> {
		await this.redis.del(this.muttererKey(id), this.tappersOfKey(id));
	}

	public async deleteOutdatedMuttererSessions(_olderThan: Date): Promise<void> {
		// キーの TTL と lastActiveAt による有効判定に任せる
	}

	public async saveTapperSession(id: MogomogoSessionId, session: Parameters<StorageProvider['saveTapperSession']>[1]): Promise<void> {
		const tappersOfKey = this.tappersOfKey(session.muttererMogomogoSessionId);
		await this.redis.multi()
			.set(this.tapperKey(id), JSON.stringify(serializeTapper(session)), 'EX', KEY_TTL_SEC)
			.zadd(tappersOfKey, session.lastActiveAt.getTime(), id)
			.expire(tappersOfKey, KEY_TTL_SEC)
			.exec();
	}

	public async loadTapperSession(id: MogomogoSessionId): Promise<TapperSession | null> {
		const raw = await this.redis.get(this.tapperKey(id));
		return raw == null ? null : deserializeTapper(JSON.parse(raw));
	}

	public async touchTapperSession(id: MogomogoSessionId, lastActiveAt: Date): Promise<void> {
		const session = await this.loadTapperSession(id);
		if (session == null) return;
		await this.saveTapperSession(id, { ...session, lastActiveAt });
	}

	public async deleteTapperSession(id: MogomogoSessionId): Promise<void> {
		const session = await this.loadTapperSession(id);
		const multi = this.redis.multi().del(this.tapperKey(id));
		if (session != null) multi.zrem(this.tappersOfKey(session.muttererMogomogoSessionId), id);
		await multi.exec();
	}

	public async countTapperSessions(muttererId: MogomogoSessionId, { activeSince }: { activeSince: Date }): Promise<number> {
		const key = this.tappersOfKey(muttererId);
		// 古いものを掃除してから数える
		const [, count] = await Promise.all([
			this.redis.zremrangebyscore(key, '-inf', `(${activeSince.getTime()}`),
			this.redis.zcount(key, activeSince.getTime(), '+inf'),
		]);
		return count;
	}

	public async deleteOutdatedTapperSessions(_olderThan: Date): Promise<void> {
		// キーの TTL と lastActiveAt による有効判定、および countTapperSessions での掃除に任せる
	}
}
