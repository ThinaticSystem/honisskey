/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What browsers get of an approved plugin, below `/plugin-assets/<id>/<digest>/`: the files of its screen
// (`client/...`) and its words (`locale/<language>.json`). `<digest>` is the one the admin approved.
//
// Code of a screen runs with the rights of whoever opens the page, so no byte may differ from what was
// approved: only what was read and hashed when the server started is sent (the disk is not read again), only
// under exactly the name it was listed with, and only while the approval in the database names that digest.
// Everything else is 404 without a reason. No login: like the client's own files, they hold no secrets.

import { Injectable } from '@nestjs/common';
import { languages, primaries } from 'i18n/const';
import { bindThis } from '@/decorators.js';
import { LoggerService } from '@/core/LoggerService.js';
import type Logger from '@/logger.js';
import { BUDGET } from './plugin-budget.js';
import { approvalSubject, clientCodeAllowed, installedPlugins, pluginFiles, type PluginManifest } from './plugin-registry.js';
import { isObject } from './plugin-schema.js';
import { PluginStateService } from './PluginStateService.js';
import type { IncomingHttpHeaders } from 'node:http';
import type { FastifyInstance, FastifyPluginOptions, FastifyReply, FastifyRequest, HTTPMethods } from 'fastify';

export const PLUGIN_ASSETS_PREFIX = '/plugin-assets';

/** Read from the request line as it came: nothing is decoded or normalised, and a query does not fit */
const ASSET_URL = new RegExp(`^${PLUGIN_ASSETS_PREFIX}/([a-z0-9-]+)/([0-9a-f]{64})/([^?#]+)$`);
const WORDS_NAME = /^locale\/([A-Za-z-]+)\.json$/;
const METHODS: HTTPMethods[] = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const CORE_LANGUAGES: ReadonlySet<string> = new Set(languages);

/**
 * Whether a browser asks for the script of a service worker: every such request has `Service-Worker`, newer
 * browsers also say it in `Sec-Fetch-Dest`. A registration stays after the script is 404, so it would run the
 * code after a revocation; these get nothing. A browser that sends neither cannot be told apart.
 */
const isServiceWorkerLoad = (headers: IncomingHttpHeaders): boolean => headers['service-worker'] !== undefined || headers['sec-fetch-dest'] === 'serviceworker';

const JAVASCRIPT = 'text/javascript; charset=utf-8';
/** By the extension a file was accepted with (plugin-files.ts) */
const TYPES: readonly [string, string][] = [
	['.js', JAVASCRIPT],
	['.json', 'application/json; charset=utf-8'],
	['.svg', 'image/svg+xml'],
	['.png', 'image/png'],
	['.webp', 'image/webp'],
	['.woff2', 'font/woff2'],
	['.wasm', 'application/wasm'],
];

type Asset = { type: string; content: Buffer };

/**
 * The languages whose words make up `language`, later ones on top, as `packages/i18n` does it for core. A
 * plugin without `ja-JP` has `en-US` as its base.
 */
export function languageChain(language: string, has: (language: string) => boolean): string[] {
	const base = has('ja-JP') ? 'ja-JP' : 'en-US';
	if (language === 'ja-JP') return [base];
	if (language === 'ja-KS' || language === 'en-US') return [base, language];
	const [primary] = language.split('-');
	const main = Object.hasOwn(primaries, primary) ? [`${primary}-${primaries[primary as keyof typeof primaries]}`] : [];
	return [base, 'en-US', ...main, language];
}

/** As core merges locales: an empty word counts as missing */
function merge(base: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
	const merged = { ...base };
	for (const [key, value] of Object.entries(over)) {
		if (value === '') continue;
		const below = Object.hasOwn(merged, key) ? merged[key] : null;
		merged[key] = isObject(value) ? merge(isObject(below) ? below : {}, value) : value;
	}
	return merged;
}

/**
 * What was built, kept up to `maxBytes` in all: the oldest go first, and an item above it is not kept. `build`
 * runs only when `key` is not there, and nothing else runs between the look and the keeping, so requests that
 * come together build once.
 */
export function keptUpTo(maxBytes: number): (key: string, build: () => Buffer) => Buffer {
	const kept = new Map<string, Buffer>();
	let total = 0;
	return (key, build) => {
		const found = kept.get(key);
		if (found !== undefined) return found;
		const item = build();
		if (item.length > maxBytes) return item;
		kept.set(key, item);
		total += item.length;
		// A map goes through its keys in the order they were added
		for (const [oldest, { length }] of kept) {
			if (total <= maxBytes) break;
			kept.delete(oldest);
			total -= length;
		}
		return item;
	};
}

/**
 * The words of a plugin in one of core's languages, missing ones filled from its other locale files. Built
 * from the verified bytes, once for the files that make them up: languages made of the same files have the same
 * words and share what is kept. Null for another language or a plugin without words.
 */
function wordsOf(manifest: PluginManifest, language: string, kept: ReturnType<typeof keptUpTo>): Buffer | null {
	const { locales } = pluginFiles(manifest).held;
	if (!CORE_LANGUAGES.has(language) || locales.size === 0) return null;
	const names = [...new Set(languageChain(language, found => locales.has(found)))].filter(name => locales.has(name));
	// The digest stands for the plugin and for the bytes of these files
	return kept(`${approvalSubject(manifest).digest} ${names.join(' ')}`, () => {
		let words: Record<string, unknown> = {};
		// An object with strings at the ends: checked when the plugin was loaded
		for (const name of names) words = merge(words, JSON.parse(locales.get(name)!.toString('utf8')) as Record<string, unknown>);
		return Buffer.from(JSON.stringify(words));
	});
}

@Injectable()
export class PluginAssetServerService {
	private logger: Logger;
	/** Gone with the process, like the plugins that were read at its start */
	private readonly keptWords = keptUpTo(BUDGET.words.keptBytes);

	constructor(
		private pluginStateService: PluginStateService,
		loggerService: LoggerService,
	) {
		this.logger = loggerService.getLogger('plugin');
	}

	@bindThis
	public createServer(fastify: FastifyInstance, _options: FastifyPluginOptions, done: (err?: Error) => void): void {
		// Answered before a body would be read
		for (const url of ['/', '/*']) fastify.route({ method: METHODS, url, onRequest: this.serve, handler: this.serve });
		done();
	}

	@bindThis
	private async serve(request: FastifyRequest, reply: FastifyReply): Promise<FastifyReply> {
		let asset: Asset | null = null;
		if ((request.method === 'GET' || request.method === 'HEAD') && !isServiceWorkerLoad(request.headers)) {
			try {
				asset = await this.assetAt(request.raw.url ?? '');
			} catch (err) {
				this.logger.error(`A file of a plugin could not be served: ${err instanceof Error ? err.message : String(err)}`);
			}
		}
		reply.header('X-Content-Type-Options', 'nosniff');
		if (asset == null) return reply.code(404).header('Cache-Control', 'no-store').send();
		// NOTE: an approval can be revoked, which does not reach copies that are already there
		reply.header('Cache-Control', 'private, max-age=31536000, immutable').type(asset.type);
		// Opened by itself, a picture with a script in it must not run it
		if (asset.type !== JAVASCRIPT) reply.header('Content-Security-Policy', 'default-src \'none\'; sandbox');
		// Or a copy the browser kept from an `import()` would answer the request that registers it as a service worker
		else reply.header('Vary', 'Service-Worker');
		return reply.send(asset.content);
	}

	/** What may be sent for this request line now, or null */
	private async assetAt(url: string): Promise<Asset | null> {
		const match = ASSET_URL.exec(url);
		if (match == null) return null;
		const [, id, digest, name] = match;
		const manifest = installedPlugins().find(plugin => plugin.id === id)?.manifest;
		if (manifest == null || approvalSubject(manifest).digest !== digest) return null;
		const language = WORDS_NAME.exec(name)?.[1];
		if (language !== undefined) {
			// Also while the plugin is turned off: the page that says so uses its title
			if (!(await this.pluginStateService.status(manifest)).approved) return null;
			const content = wordsOf(manifest, language, this.keptWords);
			return content == null ? null : { type: 'application/json; charset=utf-8', content };
		}
		if (!clientCodeAllowed() || manifest.client == null) return null;
		// Exactly a listed name, never a path: `.`, `..`, `//`, `%` and other letter cases are simply not in the list
		const content = pluginFiles(manifest).held.client.get(name);
		const type = TYPES.find(([extension]) => name.endsWith(extension))?.[1];
		if (content == null || type === undefined) return null;
		// Asked every time, so that what another process changed counts at once
		return (await this.pluginStateService.status(manifest)).active ? { type, content } : null;
	}
}
