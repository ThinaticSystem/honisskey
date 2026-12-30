/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest is: its fields, and what is read out of them in more than one place. What keeps one from being loaded
// is in manifest/load.ts

import { CORE_EVENTS, type CoreEventName } from '../core-events.js';
import { valueAt } from '../misc/json.js';
import type { ValueSchema } from './value-schema.js';

export type PluginEndpointDeclaration = {
	requireCredential?: boolean;
	requireModerator?: boolean;
	requireAdmin?: boolean;
	/** `read` and `write` become `read:plugin:<id>` etc. */
	permission?: 'read' | 'write' | 'write:admin';

	limit?: { durationMs: number; max: number };
	params: Record<string, unknown>;
	errors?: Record<string, { id: string; message: string }>;

	/** Which error to return when the endpoint may not run (see `whenDisabled`) */
	unavailableError?: string;
	/** What happens while the plugin is turned off or not configured */
	whenDisabled?: 'reject' | 'run-if-configured' | 'run';

	/** Calling this endpoint makes the caller reachable by this plugin for this long */
	reachableForSec?: number;
};

/**
 * What the screen side of a plugin may say it uses: parts of the client's host and features of the browser.
 * Shown to the admin who approves; the server does not enforce it.
 */
export const CLIENT_USES = [
	'page', 'navigation', 'widget', 'persistent', 'noteMenu', 'timelineButton',
	'place:avatar', 'place:user.header', 'place:user.popup', 'place:admin.user',
	'api', 'stream', 'policies', 'deviceStore', 'userSettings', 'onLeave', 'notifications',
	'microphone', 'webrtc', 'audioPlayback',
] as const;

/** An achievement of a plugin. Its words are in the locale files; the server names it `<plugin id>:<name>` */
type PluginAchievement = {
	name: string;
	/** `/fluent-emoji/<code>.png` of core, or an image below `client/` */
	image: string;
	/** Colors of the bottom and the top */
	background?: [string, string];
	frame: 'bronze' | 'silver' | 'gold' | 'platinum';
};

/**
 * When a client loads the code of a screen: `start` with its own start (it waits shortly for it), `shown` once
 * its screen is up, `opened` when a page or widget of the plugin is first drawn
 */
export const LOAD_TIMES = ['start', 'shown', 'opened'] as const;
/** For visitors also: not at all */
export const SIGNED_OUT_LOAD_TIMES = [...LOAD_TIMES, 'never'] as const;

export type PluginClient = {
	apiVersion: 1;
	/** A module below `client/` */
	entry: string;
	/** `start` for each that is left out */
	load?: { signedIn?: typeof LOAD_TIMES[number]; signedOut?: typeof SIGNED_OUT_LOAD_TIMES[number] };

	/**
	 * `replace`: takes the place of a page of the client. `alternatives`: other paths an admin can open it at.
	 * `titles`: keys of `_manifest.names` an admin can call it by, the default first.
	 * `navigation`: the page has an item in the navigation bar, shown before any code runs. `before`: the key of
	 * the item of the client it wants to stand before. `policies`: only for who has one of these policies
	 */
	pages?: {
		path: string;
		replace?: boolean;
		alternatives?: string[];
		titles?: string[];
		navigation?: { before?: string; policies?: string[] };
	}[];

	/**
	 * Widgets the screen adds, so that an admin can choose what they are called before any code runs.
	 * `page`: the `path` of the page the widget leads to. `policies` as of a navigation item
	 */
	widgets?: { name: string; titles?: string[]; page?: string; policies?: string[] }[];

	/**
	 * A button in the header of the timeline, shown before any code runs, that opens a part of the screen in a
	 * small window. `policies` as of a navigation item
	 */
	timelineButton?: { policies?: string[] };

	uses?: (typeof CLIENT_USES)[number][];
	/** Endpoints of core the screen calls besides the plugin's own */
	coreApi?: string[];
};

/** Fields that only a component can serve: a manifest that has one needs a `component` */
export const COMPONENT_FIELDS = ['endpoints', 'channels', 'userEvents', 'timers', 'subscribes', 'upstreams', 'config', 'requires', 'moderationLogTypes'] as const;

export type PluginManifest = {
	apiVersion: 1;
	id: string;
	version: string;
	description?: string;
	/** Class name of an icon, for the screens that list plugins */
	icon?: string;

	/** The server side. A plugin has this, `client` or both */
	component?: string;
	/** The screen side: files under `client/` */
	client?: PluginClient;

	config?: Record<string, unknown>;
	/** Dotted paths of `config` that must have a value for the plugin to work */
	requires?: string[];

	upstreams?: {
		name: string;
		baseUrlConfig?: string;
		defaultBaseUrl: string;
		secretHeader?: { name: string; value: string };
		timeoutMs: number;
	}[];

	endpoints?: Record<string, PluginEndpointDeclaration>;
	/** `toOne`: the plugin may also send this event to a single user (`events.publish-to`) */
	channels?: Record<string, { requireCredential?: boolean; events: Record<string, { filter: 'none' | 'subject'; toOne?: boolean }> }>;
	/** `to`: names of ranges of users (manifest/user-ranges.ts) */
	userEvents?: Record<string, { to: string[] }>;

	policies?: Record<string, { type: 'boolean' | 'integer'; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' }>;
	moderationLogTypes?: string[];
	/** In the order they are shown */
	achievements?: PluginAchievement[];

	timers?: Record<string, { intervalSec: number }>;
	subscribes?: CoreEventName[];
	userSettings?: Record<string, unknown>;
};

export type PluginPage = NonNullable<PluginClient['pages']>[number];
export type PluginWidget = NonNullable<PluginClient['widgets']>[number];
export type PluginUpstream = NonNullable<PluginManifest['upstreams']>[number];

/** The host adds or removes these itself */
export const FORBIDDEN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'proxy-authorization', 'upgrade']);

export const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
export const MAX_ID_LENGTH = 32;
/** Whether `name` can be the id of a plugin, and so of stored data of one */
export const isPluginId = (name: string): boolean => name.length <= MAX_ID_LENGTH && PLUGIN_ID.test(name);

/** The field of a schema at `path`, names joined by dots, or undefined */
export function fieldAt(schema: ValueSchema | undefined, path: string): ValueSchema | undefined {
	let field = schema;
	for (const key of path.split('.')) {
		field = field?.properties && Object.hasOwn(field.properties, key) ? field.properties[key] : undefined;
	}
	return field;
}

export function isPlainHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
	} catch {
		return false;
	}
}

/** The base URL when the config field that names it holds `configured` */
export const baseUrlWith = (upstream: PluginUpstream, configured: unknown): string =>
	typeof configured === 'string' && configured !== '' ? configured : upstream.defaultBaseUrl;

/**
 * Where requests of an upstream go, and its secret header with them: the URL in the config (the manifest's
 * default with the admin's value on top), or `defaultBaseUrl` when that is empty. The list shown to admins
 * and the requests both use this.
 */
export function upstreamBase(upstream: PluginUpstream, config: unknown): string {
	return baseUrlWith(upstream, upstream.baseUrlConfig == null ? undefined : valueAt(config, upstream.baseUrlConfig));
}

/** The config fields that a value of a secret header names in braces */
export const secretPathsIn = (template: string): string[] => [...template.matchAll(/\{([\w.]+)\}/g)].map(([, path]) => path);

/** Where a page can be opened, the default first */
export const pathsOf = (page: PluginPage): string[] => [page.path, ...page.alternatives ?? []];

/** What of a plugin goes on after an admin turns it off (nothing does once the approval is revoked) */
export function afterTurnOffOf(manifest: PluginManifest) {
	return {
		endpoints: Object.entries(manifest.endpoints ?? {})
			.filter(([, endpoint]) => (endpoint.whenDisabled ?? 'reject') !== 'reject')
			.map(([name, endpoint]) => ({ name, whenDisabled: endpoint.whenDisabled! })),
		timers: Object.entries(manifest.timers ?? {}).map(([name, { intervalSec }]) => ({ name, intervalSec })),
		events: (manifest.subscribes ?? []).filter(name => CORE_EVENTS[name].whileOff),
	};
}

export const hasCleanUp = ({ endpoints, timers, events }: ReturnType<typeof afterTurnOffOf>): boolean =>
	endpoints.length + timers.length + events.length > 0;
