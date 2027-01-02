/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * The call server (WebRTC SFU) of mogomogo: Cloudflare Realtime. To use another one, build the plugin with a file of
 * the same name and exports in place of this one (../README.md).
 */
import { CfRealtimeWebRtcServerProvider } from 'mogomogo/cf-realtime';
import type { WebRtcServerProvider } from 'mogomogo';

export type CallServerOptions = {
	/** The settings of the plugin. Of a secret one only its value where the manifest says it is `readable` */
	config: Readonly<Record<string, unknown>>;
	/** Goes out through the host: only to the `server.upstreams` of the manifest, which add their secret header */
	fetch: typeof fetch;
};

/** The settings without which there is no call server, as in `requiredConfig` of the manifest */
export const requiredSettings: readonly string[] = ['cloudflareRealtime.appId', 'cloudflareRealtime.appToken'];

export const createWebRtcServerProvider = ({ config, fetch }: CallServerOptions): WebRtcServerProvider => {
	const { appId, baseUrl } = config.cloudflareRealtime as { appId: string; baseUrl: string };
	// NOTE: the real token never enters the component. The host sets the Authorization header.
	return new CfRealtimeWebRtcServerProvider({ appId, apiToken: 'set-by-host', baseUrl, fetch });
};
