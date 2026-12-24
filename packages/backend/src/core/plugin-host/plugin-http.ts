/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Outbound HTTP of a plugin: only below the upstreams its manifest declares (which the admin approved, or
// whose URL the admin set), with the secret header added here, without following redirects. It goes out
// the way core's own requests do: the same proxy settings and the same refusal of private addresses.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import fetch from 'node-fetch';
import { isPrivateIp, type HttpRequestService } from '@/core/HttpRequestService.js';
import type { Config } from '@/config.js';
import type { PluginManifest } from './plugin-registry.js';
import type { ResolvedConfig } from './plugin-config.js';

const MAX_RESPONSE_BYTES = 1024 * 1024;
const FORBIDDEN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'proxy-authorization', 'upgrade']);
/** Encoded `/`, `\`, `.`, `%` and NUL: an upstream that decodes them would read a different path */
const AMBIGUOUS_PATH = /%(2f|5c|2e|25|00)/i;

export type PluginHttpRequest = {
	method: string;
	url: string;
	headers: { name: string; value: string }[];
	body: string | undefined;
};

export type OutboundRules = {
	httpRequestService: Pick<HttpRequestService, 'getAgentByUrl'>;
	config: Pick<Config, 'proxy' | 'proxyBypassHosts' | 'allowedPrivateNetworks' | 'userAgent'>;
};

/**
 * Core checks the address when it connects. Through a proxy the connection is made elsewhere, so the
 * address is looked up here first. A name that only the proxy can resolve is left to the proxy.
 */
async function refusePrivateThroughProxy(url: URL, config: OutboundRules['config']): Promise<void> {
	if (process.env.NODE_ENV !== 'production' || !config.proxy || (config.proxyBypassHosts ?? []).includes(url.hostname)) return;
	const host = url.hostname.replace(/^\[|\]$/g, '');
	const addresses = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
	if (addresses.some(({ address }) => isPrivateIp(config, address))) throw new Error('request denied: private address');
}

export async function sendPluginHttp(manifest: PluginManifest, config: Extract<ResolvedConfig, { ok: true }>, request: PluginHttpRequest, outbound: OutboundRules): Promise<{ status: number; body: string }> {
	const url = new URL(request.url);
	// Refuse anything a URL parser would rewrite (`..`, userinfo): the upstream could read it differently
	if (url.href !== request.url || url.username || url.password || (url.protocol !== 'https:' && url.protocol !== 'http:') || AMBIGUOUS_PATH.test(url.pathname)) {
		throw new Error('request denied: not a plain http(s) URL');
	}
	const upstream = (manifest.upstreams ?? []).map(declared => {
		const configured = declared.baseUrlConfig?.split('.').reduce<unknown>((value, key) => (value as Record<string, unknown> | undefined)?.[key], config.value);
		return { declared, base: new URL(typeof configured === 'string' && configured !== '' ? configured : declared.defaultBaseUrl) };
	}).find(({ base }) => base.protocol === url.protocol && base.host === url.host
		&& url.pathname.startsWith(base.pathname.endsWith('/') ? base.pathname : `${base.pathname}/`));
	if (upstream == null) throw new Error('request denied: not an upstream declared in the manifest');

	const headers = new Map<string, string>([['user-agent', outbound.config.userAgent]]);
	for (const { name, value } of request.headers) {
		if (!FORBIDDEN_HEADERS.has(name.toLowerCase())) headers.set(name.toLowerCase(), value);
	}
	const secretHeader = upstream.declared.secretHeader;
	if (secretHeader) {
		headers.set(secretHeader.name.toLowerCase(), secretHeader.value.replace(/\{([\w.]+)\}/g, (_, path: string) => {
			const value = config.secret(path);
			if (value == null) throw new Error(`secret ${path} is not set`);
			return value;
		}));
	}

	await refusePrivateThroughProxy(url, outbound.config);
	const response = await fetch(url, {
		method: request.method,
		headers: Object.fromEntries(headers),
		body: request.body,
		redirect: 'manual',
		size: MAX_RESPONSE_BYTES,
		agent: target => outbound.httpRequestService.getAgentByUrl(target),
		signal: AbortSignal.timeout(upstream.declared.timeoutMs),
	});
	return { status: response.status, body: await response.text() };
}
