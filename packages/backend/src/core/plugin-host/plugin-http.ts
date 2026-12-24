/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Outbound HTTP of a plugin: only below the upstreams its manifest declares, with the secret header
// added here, without following redirects.

import type { PluginManifest } from './plugin-registry.js';
import type { ResolvedConfig } from './plugin-config.js';

const MAX_RESPONSE_BYTES = 1024 * 1024;
const FORBIDDEN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'proxy-authorization', 'upgrade']);

export type PluginHttpRequest = {
	method: string;
	url: string;
	headers: { name: string; value: string }[];
	body: string | undefined;
};

export async function sendPluginHttp(manifest: PluginManifest, config: Extract<ResolvedConfig, { ok: true }>, request: PluginHttpRequest): Promise<{ status: number; body: string }> {
	const url = new URL(request.url);
	// Refuse anything a URL parser would rewrite (`..`, userinfo): the upstream could read it differently
	if (url.href !== request.url || url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:')) {
		throw new Error('request denied: not a plain http(s) URL');
	}
	const upstream = (manifest.upstreams ?? []).map(declared => {
		const configured = declared.baseUrlConfig?.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], config.value);
		return { declared, base: new URL(typeof configured === 'string' && configured !== '' ? configured : declared.defaultBaseUrl) };
	}).find(({ base }) => base.protocol === url.protocol && base.host === url.host
		&& url.pathname.startsWith(base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`));
	if (upstream == null) throw new Error('request denied: not an upstream declared in the manifest');

	const headers = new Headers();
	for (const { name, value } of request.headers) {
		if (!FORBIDDEN_HEADERS.has(name.toLowerCase())) headers.set(name, value);
	}
	const secretHeader = upstream.declared.secretHeader;
	if (secretHeader) {
		headers.set(secretHeader.name, secretHeader.value.replace(/\{([\w.]+)\}/g, (_, path: string) => {
			const value = config.secret(path);
			if (value == null) throw new Error(`secret ${path} is not set`);
			return value;
		}));
	}

	const response = await fetch(url, {
		method: request.method,
		headers,
		body: request.body,
		redirect: 'manual',
		signal: AbortSignal.timeout(upstream.declared.timeoutMs),
	});
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body ?? []) {
		size += chunk.byteLength;
		if (size > MAX_RESPONSE_BYTES) throw new Error('response is too large');
		chunks.push(chunk);
	}
	return { status: response.status, body: Buffer.concat(chunks).toString('utf8') };
}
