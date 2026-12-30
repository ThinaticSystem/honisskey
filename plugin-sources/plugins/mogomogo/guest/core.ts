/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * What the guest of mogomogo stands on: its settings, its log, and the call library on top of the host's interfaces.
 */
import * as config from 'honiplug:host/config@0.2.0';
import { send } from 'honiplug:host/http-out@0.2.0';
import { write } from 'honiplug:host/logger@0.2.0';
import { Mogomogo, type WebRtcServerProvider } from 'mogomogo';
import { RedisStorageProvider } from 'mogomogo/redis';
import { createWebRtcServerProvider, requiredSettings } from './call-server.ts';
import { createHostRedisClient } from './redis-over-kv.ts';

/** The stream channel of who is mogomogo-ing */
export const CHANNEL = 'mogomogoingUsers';

/** A browser says every so often that it still speaks or listens: after this many times in a row without a word it is gone */
const KEEP_ALIVE_INTERVAL_SEC = 20;
const KEEP_ALIVE_TRIES = 3;

/** What the guest reads of the settings; those of the call server are read by call-server.ts */
export type Config = {
	iceServers: { urls: string | string[]; username?: string; credential?: string }[];
	/** Not declared by the manifest: only a test gives it, to not wait for minutes */
	keepAliveIntervalSec?: number;
	audio: { maxBitrate: number };
};

/** An error declared for the endpoint in the manifest */
export class Declared extends Error {
	readonly declared: string;

	constructor(declared: string) {
		super(declared);
		this.declared = declared;
	}
}

export const describe = (error: unknown): string => error instanceof Error ? `${error.name}: ${error.message}` : String(error);
export const log = (level: 'info' | 'warn' | 'error', message: string, attributes?: Record<string, unknown>) =>
	write(level, message, attributes === undefined ? undefined : JSON.stringify(attributes));
export const warn = (message: string, error: unknown) => log('warn', `${message}: ${describe(error)}`);

export const readConfig = (): Config => JSON.parse(config.get()) as Config;
export const isConfigured = () => requiredSettings.every(path => config.isSet(path));

/** The library's `fetch` option on top of the host's outbound HTTP (the adapter uses `ok`, `status`, `text` and `json`) */
const hostFetch = (async (input: URL | string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
	const response = send(
		init.method ?? 'GET',
		String(input),
		Object.entries(init.headers ?? {}).map(([name, value]) => ({ name, value })),
		init.body,
	);

	return {
		ok: response.status >= 200 && response.status < 300,
		status: response.status,
		text: async () => response.body,
		json: async () => JSON.parse(response.body) as unknown,
	};
}) as unknown as typeof fetch;

export const keepAliveIntervalSec = (current: Config): number => current.keepAliveIntervalSec ?? KEEP_ALIVE_INTERVAL_SEC;
// Half an interval more than the tries, so that the last of them can still arrive
export const sessionTimeoutMs = (current: Config): number => keepAliveIntervalSec(current) * 1000 * (KEEP_ALIVE_TRIES + 0.5);

export const callServer = (current: Config): WebRtcServerProvider => createWebRtcServerProvider({ config: current, fetch: hostFetch });

export const storageOptions = () => ({ redis: createHostRedisClient(), keyPrefix: 'mogomogo' });

export const createCore = (
	current: Config,
	webRtcServerProvider: WebRtcServerProvider = callServer(current),
	storageProvider: RedisStorageProvider = new RedisStorageProvider(storageOptions()),
) => new Mogomogo({
	webRtcServerProvider,
	storageProvider,
	config: {
		sessionTimeout: sessionTimeoutMs(current),
		reportError: error => warn('Recovered from a mogomogo error', error),
	},
});

let cached: { key: string; core: Mogomogo } | null = null;

/** Also usable while the plugin is turned off: stopping and cleaning up must still work */
export const core = (): Mogomogo => {
	if (!isConfigured()) throw new Declared('MOGOMOGO_DISABLED');
	const key = config.get();
	if (cached?.key === key) return cached.core;
	cached = { key, core: createCore(JSON.parse(key) as Config) };

	return cached.core;
};
