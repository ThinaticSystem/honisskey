/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// プレビューでは misskey-js の型しか使わない
// eslint-disable-next-line @typescript-eslint/no-namespace
export namespace entities {
	export type UserLite = {
		id: string;
		username: string;
		host: string | null;
		name: string | null;
		avatarUrl: string;
	};
	export type User = UserLite;
	export type MogomogoConfigResponse = {
		enabled: boolean;
		iceServers: { urls: string[]; username?: string; credential?: string; }[];
		maxBitrate: number;
		keepAliveIntervalSec: number;
	};
}

export interface IStream {
	on(type: string, listener: (payload: any) => void): void;
}
