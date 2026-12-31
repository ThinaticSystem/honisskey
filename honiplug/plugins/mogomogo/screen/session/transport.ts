/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/*
 * 通話のライブラリ（mogomogo/client）と、モゴモゴの API のつなぎ
 */

import { apiErrorCode } from './errors.js';
import type { KeepAliveResult, MutteringSessionOptions, MutteringTransport, TappingTransport } from 'mogomogo/client';
import type { Host } from 'honiplug-kit';

type Api = Host['api'];

/** 生きている知らせの答え。終わったと分かるエラーは、終わりとして渡す（ほかは投げて、送り直させる） */
async function keepAlive(
	request: () => Promise<KeepAliveResult>,
	endings: Record<string, KeepAliveResult & { isActive: false }>,
): Promise<KeepAliveResult> {
	try {
		return await request();
	} catch (error) {
		const code = apiErrorCode(error);
		if (code != null && code in endings) return endings[code];
		throw error;
	}
}

export function speakTransport(api: Api): MutteringTransport {
	return {
		start: async ({ sessionDescription, tracks }) => {
			const answer = await api('mogomogo/speak/start', { sdp: sessionDescription.sdp, tracks });
			return { mogomogoSessionId: answer.sessionId, sessionDescription: answer.sessionDescription };
		},

		keepAlive: ({ mogomogoSessionId }) => keepAlive(async () => {
			const { listenersCount } = await api('mogomogo/speak/keep-alive', { sessionId: mogomogoSessionId });
			return { isActive: true, tappersCount: listenersCount };
		}, {
			NOT_MOGOMOGOING: { isActive: false },
			MOGOMOGO_DISABLED: { isActive: false },
			MOGOMOGO_REPLACED: { isActive: false, reason: 'replaced' },
			MOGOMOGO_NOT_ALLOWED: { isActive: false, reason: 'rejected' },
		}),

		stop: async ({ mogomogoSessionId }) => {
			await api('mogomogo/speak/stop', { sessionId: mogomogoSessionId });
		},
	};
}

export function listenTransport(api: Api, userId: string): TappingTransport {
	return {
		start: async () => {
			const { sessionId, tracks, requiresImmediateRenegotiation, sessionDescription } = await api('mogomogo/listen/start', { userId });
			return requiresImmediateRenegotiation && sessionDescription != null
				? { mogomogoSessionId: sessionId, tracks, requiresImmediateRenegotiation: true, sessionDescription }
				: { mogomogoSessionId: sessionId, tracks, requiresImmediateRenegotiation: false };
		},

		renegotiate: async ({ mogomogoSessionId, sessionDescription }) => {
			await api('mogomogo/listen/renegotiate', { sessionId: mogomogoSessionId, sdp: sessionDescription.sdp });
		},

		keepAlive: ({ mogomogoSessionId }) => keepAlive(async () => {
			const { isMogomogoing, listenersCount } = await api('mogomogo/listen/keep-alive', { sessionId: mogomogoSessionId });
			return isMogomogoing ? { isActive: true, tappersCount: listenersCount } : { isActive: false };
		}, {
			NO_SUCH_LISTEN_SESSION: { isActive: false },
			MOGOMOGO_DISABLED: { isActive: false },
			MOGOMOGO_LISTEN_NOT_ALLOWED: { isActive: false, reason: 'rejected' },
		}),

		stop: async ({ mogomogoSessionId }) => {
			await api('mogomogo/listen/stop', { sessionId: mogomogoSessionId });
		},
	};
}

type Config = {
	maxBitrate: number;
	/** 配信と聞き耳に共通する、セッションの設定 */
	session: Pick<MutteringSessionOptions, 'rtcConfiguration' | 'keepAliveInterval'>;
};

export type ConfigLoader = () => Promise<Config>;

/** 初めて使う時に読み、読めなければ次に読み直す */
export function createConfigLoader(api: Api): ConfigLoader {
	let loading: Promise<Config> | null = null;

	async function load(): Promise<Config> {
		const { maxBitrate, iceServers, keepAliveIntervalSec } = await api('mogomogo/config', {});
		return { maxBitrate, session: { rtcConfiguration: { iceServers, bundlePolicy: 'max-bundle' }, keepAliveInterval: keepAliveIntervalSec * 1000 } };
	}

	return () => loading ??= load().catch(error => {
		loading = null;
		throw error;
	});
}
