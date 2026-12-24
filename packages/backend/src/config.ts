/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { load as loadYaml } from 'js-yaml';
import { type FastifyServerOptions } from 'fastify';
import type * as Sentry from '@sentry/node';
import type * as SentryVue from '@sentry/vue';
import type { RedisOptions as IoRedisRedisOptions } from 'ioredis';
import type { RedisOptions as BullMqRedisOptions } from 'bullmq';
import type { AccessLogConfiguration, LogFormat, LogLevelSetting } from './logging/types.js';

type RedisOptionsRequiredFields = {
	host: string;
	port: number;
	family?: number;
	pass: string;
	db?: number;
	prefix?: string;
};
type RedisOptionsSource = Partial<IoRedisRedisOptions & BullMqRedisOptions> & RedisOptionsRequiredFields;
type RedisOptionsResolved = IoRedisRedisOptions & BullMqRedisOptions & RedisOptionsRequiredFields;

type SentryBackendConfig = {
	options: Partial<Sentry.NodeOptions>;
	enableNodeProfiling: boolean;
	disabledIntegrations?: string[];
};

export type MogomogoProviderName = 'cloudflare-realtime' | 'custom';

/** モゴモゴ (one-to-many audio streaming) の設定ファイル上の型 */
type MogomogoSource = {
	/** @default 'cloudflare-realtime' */
	provider?: MogomogoProviderName;
	cloudflareRealtime?: {
		appId?: string;
		appToken?: string;
		baseUrl?: string;
	};
	customProvider?: {
		/** `createWebRtcServerProvider(options)` を export する JS モジュールのパス */
		module: string;
		options?: Record<string, unknown>;
	};
	iceServers?: MogomogoIceServer[];
	sessionTimeoutSec?: number;
	audio?: {
		maxBitrate?: number;
	};
};

export type MogomogoIceServer = {
	urls: string | string[];
	username?: string;
	credential?: string;
};

export type MogomogoConfig = {
	provider:
		| { type: 'cloudflare-realtime'; appId: string; appToken: string; baseUrl: string | undefined; }
		| { type: 'custom'; module: string; options: Record<string, unknown>; };
	iceServers: (Omit<MogomogoIceServer, 'urls'> & { urls: string[] })[];
	sessionTimeoutSec: number;
	audio: {
		maxBitrate: number;
	};
};

/**
 * 設定ファイルの型
 */
type Source = {
	url?: string;
	port?: number;
	socket?: string;
	trustProxy?: FastifyServerOptions['trustProxy'];
	chmodSocket?: string;
	enableIpRateLimit?: boolean;
	disableHsts?: boolean;
	db: {
		host: string;
		port: number;
		db?: string;
		user?: string;
		pass?: string;
		disableCache?: boolean;
		extra?: { [x: string]: string };
	};
	dbReplications?: boolean;
	dbSlaves?: {
		host: string;
		port: number;
		db: string;
		user: string;
		pass: string;
	}[];
	redis: RedisOptionsSource;
	redisForPubsub?: RedisOptionsSource;
	redisForJobQueue?: RedisOptionsSource;
	redisForTimelines?: RedisOptionsSource;
	redisForReactions?: RedisOptionsSource;
	fulltextSearch?: {
		provider?: FulltextSearchProvider;
	};
	meilisearch?: {
		host: string;
		port: string;
		apiKey: string;
		ssl?: boolean;
		index: string;
		scope?: 'local' | 'global' | string[];
	};
	sentryForBackend?: SentryBackendConfig;
	sentryForFrontend?: {
		options: Partial<SentryVue.BrowserOptions> & { dsn: string };
		vueIntegration?: SentryVue.VueIntegrationOptions | null;
		browserTracingIntegration?: Parameters<typeof SentryVue.browserTracingIntegration>[0] | null;
		replayIntegration?: Parameters<typeof SentryVue.replayIntegration>[0] | null;
	};

	publishTarballInsteadOfProvideRepositoryUrl?: boolean;

	setupPassword?: string;

	proxy?: string;
	proxySmtp?: string;
	proxyBypassHosts?: string[];

	allowedPrivateNetworks?: string[];

	maxFileSize?: number;

	clusterLimit?: number;
	threadPoolSize?: number;

	id: string;

	outgoingAddress?: string;
	outgoingAddressFamily?: 'ipv4' | 'ipv6' | 'dual';

	deliverJobConcurrency?: number;
	inboxJobConcurrency?: number;
	relationshipJobConcurrency?: number;
	deliverJobPerSec?: number;
	inboxJobPerSec?: number;
	relationshipJobPerSec?: number;
	deliverJobMaxAttempts?: number;
	inboxJobMaxAttempts?: number;

	mediaProxy?: string;
	videoThumbnailGenerator?: string;

	perChannelMaxNoteCacheCount?: number;
	perUserNotificationsMaxCount?: number;
	deactivateAntennaThreshold?: number;
	pidFile: string;

	mogomogo?: MogomogoSource;

	logging?: {
		format?: LogFormat;
		level?: LogLevelSetting;
		domains?: Record<string, LogLevelSetting> | null;
		access?: AccessLogConfiguration;
		sql?: {
			disableQueryTruncation?: boolean,
			enableQueryParamLogging?: boolean,
		}
	}
};

export type Config = {
	url: string;
	port: number;
	socket: string | undefined;
	trustProxy: NonNullable<FastifyServerOptions['trustProxy']>;
	chmodSocket: string | undefined;
	enableIpRateLimit: boolean;
	disableHsts: boolean | undefined;
	db: {
		host: string;
		port: number;
		db: string;
		user: string;
		pass: string;
		disableCache?: boolean;
		extra?: { [x: string]: string };
	};
	dbReplications: boolean | undefined;
	dbSlaves: {
		host: string;
		port: number;
		db: string;
		user: string;
		pass: string;
	}[] | undefined;
	fulltextSearch?: {
		provider?: FulltextSearchProvider;
	};
	meilisearch: {
		host: string;
		port: string;
		apiKey: string;
		ssl?: boolean;
		index: string;
		scope?: 'local' | 'global' | string[];
	} | undefined;
	proxy: string | undefined;
	proxySmtp: string | undefined;
	proxyBypassHosts: string[] | undefined;
	allowedPrivateNetworks: string[] | undefined;
	maxFileSize: number;
	clusterLimit: number | undefined;
	threadPoolSize: number;
	id: string;
	outgoingAddress: string | undefined;
	outgoingAddressFamily: 'ipv4' | 'ipv6' | 'dual' | undefined;
	deliverJobConcurrency: number | undefined;
	inboxJobConcurrency: number | undefined;
	relationshipJobConcurrency: number | undefined;
	deliverJobPerSec: number | undefined;
	inboxJobPerSec: number | undefined;
	relationshipJobPerSec: number | undefined;
	deliverJobMaxAttempts: number | undefined;
	inboxJobMaxAttempts: number | undefined;
	logging?: {
		format?: LogFormat;
		level?: LogLevelSetting;
		domains?: Record<string, LogLevelSetting> | null;
		access?: AccessLogConfiguration;
		sql?: {
			disableQueryTruncation?: boolean,
			enableQueryParamLogging?: boolean,
		}
	}

	version: string;
	publishTarballInsteadOfProvideRepositoryUrl: boolean;
	setupPassword: string | undefined;
	host: string;
	hostname: string;
	scheme: string;
	wsScheme: string;
	apiUrl: string;
	wsUrl: string;
	authUrl: string;
	driveUrl: string;
	userAgent: string;
	frontendManifestExists: boolean;
	frontendEmbedManifestExists: boolean;
	rootDir: string;
	mediaProxy: string;
	externalMediaProxyEnabled: boolean;
	videoThumbnailGenerator: string | null;
	redis: RedisOptionsResolved;
	redisForPubsub: RedisOptionsResolved;
	redisForJobQueue: RedisOptionsResolved;
	redisForTimelines: RedisOptionsResolved;
	redisForReactions: RedisOptionsResolved;
	sentryForBackend: SentryBackendConfig | undefined;
	sentryForFrontend: {
		options: Partial<SentryVue.BrowserOptions> & { dsn: string };
		vueIntegration?: SentryVue.VueIntegrationOptions | null;
		browserTracingIntegration?: Parameters<typeof SentryVue.browserTracingIntegration>[0] | null;
		replayIntegration?: Parameters<typeof SentryVue.replayIntegration>[0] | null;
	} | undefined;
	perChannelMaxNoteCacheCount: number;
	perUserNotificationsMaxCount: number;
	deactivateAntennaThreshold: number;
	pidFile: string;
	/** null: モゴモゴを使えない（設定されていないか、mogomogoConfigError のとおり設定に不備がある） */
	mogomogo: MogomogoConfig | null;
	/** モゴモゴの設定の不備（起動は止めず、モゴモゴだけを使えなくする） */
	mogomogoConfigError: string | null;
};

export type FulltextSearchProvider = 'sqlLike' | 'sqlPgroonga' | 'meilisearch';

const _filename = fileURLToPath(import.meta.url);
const _dirname = dirname(_filename);

/** Path of repository root directory */
let rootDir = _dirname;
// 見つかるまで上に遡る
while (!fs.existsSync(resolve(rootDir, 'packages'))) {
	const parentDir = dirname(rootDir);
	if (parentDir === rootDir) {
		throw new Error('Cannot find root directory');
	}
	rootDir = parentDir;
}

/** Path of configuration directory */
const configDir = resolve(rootDir, '.config');
/** Path of built directory */
const projectBuiltDir = resolve(rootDir, 'built');

/**
 * Path of configuration file
 */
export const path = process.env.MISSKEY_CONFIG_YML
	? resolve(configDir, process.env.MISSKEY_CONFIG_YML)
	: process.env.NODE_ENV === 'test'
		? resolve(configDir, 'test.yml')
		: resolve(configDir, 'default.yml');

export function loadConfig(): Config {
	const meta = JSON.parse(fs.readFileSync(resolve(projectBuiltDir, 'meta.json'), 'utf-8'));

	const frontendManifestExists = fs.existsSync(resolve(projectBuiltDir, '_frontend_vite_/manifest.json'));
	const frontendEmbedManifestExists = fs.existsSync(resolve(projectBuiltDir, '_frontend_embed_vite_/manifest.json'));

	const config = loadYaml(fs.readFileSync(path, 'utf-8')) as Source;

	const url = tryCreateUrl(config.url ?? process.env.MISSKEY_URL ?? '');
	const version = meta.version;
	const host = url.host;
	const hostname = url.hostname;
	const scheme = url.protocol.replace(/:$/, '');
	const wsScheme = scheme.replace('http', 'ws');

	const dbDb = config.db.db ?? process.env.DATABASE_DB ?? '';
	const dbUser = config.db.user ?? process.env.DATABASE_USER ?? '';
	const dbPass = config.db.pass ?? process.env.DATABASE_PASSWORD ?? '';

	const externalMediaProxy = config.mediaProxy ?
		config.mediaProxy.endsWith('/') ? config.mediaProxy.substring(0, config.mediaProxy.length - 1) : config.mediaProxy
		: null;
	const internalMediaProxy = `${scheme}://${host}/proxy`;
	const redis = convertRedisOptions(config.redis, host);

	return {
		version,
		publishTarballInsteadOfProvideRepositoryUrl: !!config.publishTarballInsteadOfProvideRepositoryUrl,
		setupPassword: config.setupPassword,
		url: url.origin,
		port: config.port ?? parseInt(process.env.PORT ?? '', 10),
		socket: config.socket,
		trustProxy: config.trustProxy ?? [
			'10.0.0.0/8',
			'172.16.0.0/12',
			'192.168.0.0/16',
			'127.0.0.1/32',
			'::1/128',
			'fc00::/7',
		],
		chmodSocket: config.chmodSocket,
		disableHsts: config.disableHsts,
		enableIpRateLimit: config.enableIpRateLimit ?? true,
		host,
		hostname,
		scheme,
		wsScheme,
		wsUrl: `${wsScheme}://${host}`,
		apiUrl: `${scheme}://${host}/api`,
		authUrl: `${scheme}://${host}/auth`,
		driveUrl: `${scheme}://${host}/files`,
		db: { ...config.db, db: dbDb, user: dbUser, pass: dbPass },
		dbReplications: config.dbReplications,
		dbSlaves: config.dbSlaves,
		fulltextSearch: config.fulltextSearch,
		meilisearch: config.meilisearch,
		redis,
		redisForPubsub: config.redisForPubsub ? convertRedisOptions(config.redisForPubsub, host) : redis,
		redisForJobQueue: config.redisForJobQueue ? convertRedisOptions(config.redisForJobQueue, host) : redis,
		redisForTimelines: config.redisForTimelines ? convertRedisOptions(config.redisForTimelines, host) : redis,
		redisForReactions: config.redisForReactions ? convertRedisOptions(config.redisForReactions, host) : redis,
		sentryForBackend: config.sentryForBackend,
		sentryForFrontend: config.sentryForFrontend,
		id: config.id,
		proxy: config.proxy,
		proxySmtp: config.proxySmtp,
		proxyBypassHosts: config.proxyBypassHosts,
		allowedPrivateNetworks: config.allowedPrivateNetworks,
		maxFileSize: config.maxFileSize ?? 262144000,
		clusterLimit: config.clusterLimit,
		threadPoolSize: config.threadPoolSize ?? 1,
		outgoingAddress: config.outgoingAddress,
		outgoingAddressFamily: config.outgoingAddressFamily,
		deliverJobConcurrency: validateJobConcurrency('deliverJobConcurrency', config.deliverJobConcurrency),
		inboxJobConcurrency: validateJobConcurrency('inboxJobConcurrency', config.inboxJobConcurrency),
		relationshipJobConcurrency: validateJobConcurrency('relationshipJobConcurrency', config.relationshipJobConcurrency),
		deliverJobPerSec: config.deliverJobPerSec,
		inboxJobPerSec: config.inboxJobPerSec,
		relationshipJobPerSec: config.relationshipJobPerSec,
		deliverJobMaxAttempts: config.deliverJobMaxAttempts,
		inboxJobMaxAttempts: config.inboxJobMaxAttempts,
		mediaProxy: externalMediaProxy ?? internalMediaProxy,
		externalMediaProxyEnabled: externalMediaProxy !== null && externalMediaProxy !== internalMediaProxy,
		videoThumbnailGenerator: config.videoThumbnailGenerator ?
			config.videoThumbnailGenerator.endsWith('/') ? config.videoThumbnailGenerator.substring(0, config.videoThumbnailGenerator.length - 1) : config.videoThumbnailGenerator
			: null,
		userAgent: `Misskey/${version} (${config.url})`,
		frontendManifestExists: frontendManifestExists,
		frontendEmbedManifestExists: frontendEmbedManifestExists,
		rootDir,
		perChannelMaxNoteCacheCount: config.perChannelMaxNoteCacheCount ?? 1000,
		perUserNotificationsMaxCount: config.perUserNotificationsMaxCount ?? 500,
		deactivateAntennaThreshold: config.deactivateAntennaThreshold ?? (1000 * 60 * 60 * 24 * 7),
		pidFile: config.pidFile,
		...tryResolveMogomogoConfig(config.mogomogo),
		logging: config.logging,
	};
}

/** モゴモゴの設定に不備があっても Misskey は起動させ、モゴモゴだけを使えなくする（理由は起動時のログに出す） */
function tryResolveMogomogoConfig(source: MogomogoSource | undefined): { mogomogo: MogomogoConfig | null; mogomogoConfigError: string | null; } {
	try {
		return { mogomogo: resolveMogomogoConfig(source), mogomogoConfigError: null };
	} catch (err) {
		return { mogomogo: null, mogomogoConfigError: err instanceof Error ? err.message : String(err) };
	}
}

function resolveMogomogoConfig(source: MogomogoSource | undefined): MogomogoConfig | null {
	if (source == null) return null;

	const provider = ((): MogomogoConfig['provider'] => {
		switch (source.provider ?? 'cloudflare-realtime') {
			case 'cloudflare-realtime': {
				const appId = source.cloudflareRealtime?.appId ?? process.env.MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_ID;
				const appToken = source.cloudflareRealtime?.appToken ?? process.env.MISSKEY_MOGOMOGO_CLOUDFLARE_REALTIME_APP_TOKEN;
				if (!appId || !appToken) {
					throw new Error('mogomogo.cloudflareRealtime.appId and mogomogo.cloudflareRealtime.appToken are required');
				}
				return { type: 'cloudflare-realtime', appId, appToken, baseUrl: source.cloudflareRealtime?.baseUrl };
			}
			case 'custom': {
				if (!source.customProvider?.module) {
					throw new Error('mogomogo.customProvider.module is required when mogomogo.provider is "custom"');
				}
				// 相対パスは、Misskey のディレクトリ（.config の親）から見た位置にする
				return { type: 'custom', module: resolve(rootDir, source.customProvider.module), options: source.customProvider.options ?? {} };
			}
			default:
				throw new Error(`Unknown mogomogo.provider: ${source.provider}`);
		}
	})();

	const sessionTimeoutSec = source.sessionTimeoutSec ?? 60;
	if (!Number.isFinite(sessionTimeoutSec) || sessionTimeoutSec < 10) {
		throw new Error('mogomogo.sessionTimeoutSec must be 10 or more');
	}

	return {
		provider,
		iceServers: (source.iceServers ?? [{ urls: 'stun:stun.cloudflare.com:3478' }])
			.map(server => ({ ...server, urls: Array.isArray(server.urls) ? server.urls : [server.urls] })),
		sessionTimeoutSec,
		audio: {
			// Opus の上限 (510kbps) に収める
			maxBitrate: Math.min(Math.max(source.audio?.maxBitrate ?? 256_000, 32_000), 510_000),
		},
	};
}

function tryCreateUrl(url: string) {
	try {
		return new URL(url);
	} catch (_) {
		throw new Error(`url="${url}" is not a valid URL.`);
	}
}

function validateJobConcurrency(key: string, value: number | undefined) {
	if (value == null) return undefined;
	// BullMQ の Worker は 1 未満の concurrency を受け付けないため、起動時に設定キーを明示して落とす
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 1) {
		throw new Error(`${key}=${JSON.stringify(value)} is invalid. It must be a finite number greater than or equal to 1.`);
	}
	return value;
}

function convertRedisOptions(options: RedisOptionsSource, host: string): RedisOptionsResolved {
	return {
		...options,
		password: options.pass,
		prefix: options.prefix ?? host,
		family: options.family ?? 0,
		keyPrefix: `${options.prefix ?? host}:`,
		db: options.db ?? 0,
		// ioredis v6 の既定 (RESP3) ではなく、v5 と同じ RESP2 を既定にする
		protocol: options.protocol ?? 2,
	};
}
