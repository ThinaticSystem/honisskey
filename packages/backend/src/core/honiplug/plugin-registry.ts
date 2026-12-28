/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Plugins installed on this server: what their static manifests declare, and the files they bring.
// Reading them runs no plugin code. This module has no DI dependency on purpose, so that core services
// can ask what plugins declare (role policies and the like) without depending on HoniPlug.

import * as fs from 'node:fs';
import { createHash } from 'node:crypto';
import { basename, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import _Ajv from 'ajv';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { BUDGET, declarationProblem, totalsProblem, type Totals } from './plugin-budget.js';
import { canonicalJson, isObject, schemaProblem, secretFields, type ValueSchema } from './plugin-schema.js';
import { readPluginFiles, type PluginFiles } from './plugin-files.js';
import { CORE_EVENTS, type CoreEventName } from './core-events.js';
import { bootPageOf, bootWidgetOf, isOrdered, longestPlacement, pathsOf, type PluginPlacement } from './plugin-placement.js';
import { rangesFor } from './plugin-scope.js';

const Ajv = _Ajv.default;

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
export type PluginAchievement = {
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
	pages?: { path: string; replace?: boolean; alternatives?: string[]; titles?: string[]; navigation?: { before?: string; policies?: string[] } }[];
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
const COMPONENT_FIELDS = ['endpoints', 'channels', 'userEvents', 'timers', 'subscribes', 'upstreams', 'config', 'requires', 'moderationLogTypes'] as const;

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
	/** `to`: names of ranges of users (plugin-scope.ts) */
	userEvents?: Record<string, { to: string[] }>;
	policies?: Record<string, { type: 'boolean' | 'integer'; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' }>;
	moderationLogTypes?: string[];
	/** In the order they are shown */
	achievements?: PluginAchievement[];
	timers?: Record<string, { intervalSec: number }>;
	subscribes?: CoreEventName[];
	userSettings?: Record<string, unknown>;
};

export type InstalledPlugin =
	| { id: string; dir: string; manifest: PluginManifest; error: null }
	| { id: string; dir: string; manifest: null; error: string };

/**
 * The only parts of a manifest that are not part of what an admin approves: text for display, which changes
 * nothing the plugin can do. Everything else is, so a new kind of declaration is covered without listing it.
 */
const DESCRIPTIVE_FIELDS: readonly string[] = ['description'];

/**
 * What an admin approves when turning a plugin on (its digest): the whole manifest except `DESCRIPTIVE_FIELDS`,
 * the component's bytes, and the screen's files and words (`files`). Values the admin types into `config` are
 * not part of it. The other fields are a summary of `manifest` for reading.
 */
export type PluginDeclaration = {
	manifest: Record<string, unknown>;
	/** Left out for a plugin without a component */
	componentSha256?: string;
	/** Name to SHA-256 of the files of `client/` and of the locale files. Left out when there are none */
	files?: Record<string, string>;
	upstreams: { name: string; baseUrl: string; defaultBaseUrl: string; baseUrlConfig: string | null; secretHeader: { name: string; value: string } | null; timeoutMs: number }[];
	/** `readable`: the code of the plugin is given the value */
	secrets: { path: string; default: unknown; readable?: true }[];
	permissions: string[];
	endpoints: { name: string; requireCredential: boolean; requireModerator: boolean; requireAdmin: boolean; permission: string | null; whenDisabled: string; reachableForSec: number | null }[];
	channels: { name: string; requireCredential: boolean; events: { name: string; filter: string; toOne?: true }[] }[];
	userEvents: { name: string; to: string[] }[];
	policies: { name: string; type: string; default: boolean | number; aggregate: string }[];
	moderationLogTypes: string[];
	/** Names, in the order declared. Left out for a plugin that declares none */
	achievements?: string[];
	timers: { name: string; intervalSec: number }[];
	subscribes: string[];
	userSettings: Record<string, unknown> | null;
};

/** The host adds or removes these itself */
export const FORBIDDEN_HEADERS = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie', 'proxy-authorization', 'upgrade']);

const PLUGIN_ID = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MAX_ID_LENGTH = 32;
/** Whether `name` can be the id of a plugin, and so of stored data of one */
export const isPluginId = (name: string): boolean => name.length <= MAX_ID_LENGTH && PLUGIN_ID.test(name);

const localName = '^[A-Za-z][A-Za-z0-9-]{0,63}$';
/** C0, DEL and C1 */
const CONTROL_CHARACTER = /\p{Cc}/u;
/** Longest time one request can keep its caller reachable */
const MAX_REACHABLE_SEC = 60 * 60;
const objectOf = (additionalProperties: unknown, maxProperties: number = BUDGET.manifest.named) => ({ type: 'object', maxProperties, propertyNames: { pattern: localName }, additionalProperties });
const pagePath = { type: 'string', maxLength: 128, pattern: '^/' };
/** Keys of `_manifest.names` */
const titleKeys = { type: 'array', minItems: 1, maxItems: BUDGET.client.titles, uniqueItems: true, items: { type: 'string', pattern: '^[A-Za-z][A-Za-z0-9._-]{0,63}$' } };
/** Which values there are is checked in `inconsistency`, which can say them */
const loadTime = { type: 'string', maxLength: 16 };
const policyNames = { type: 'array', minItems: 1, maxItems: BUDGET.client.policies, uniqueItems: true, items: { type: 'string', pattern: localName } };

const manifestSchema = {
	type: 'object',
	additionalProperties: false,
	required: ['apiVersion', 'id', 'version'],
	properties: {
		apiVersion: { const: 1 },
		// No `_`, `:` or `--`: the id becomes a prefix of names, keys and environment variables
		id: { type: 'string', maxLength: MAX_ID_LENGTH, pattern: PLUGIN_ID.source },
		version: { type: 'string', maxLength: 32 },
		description: { type: 'string', maxLength: 512 },
		icon: { type: 'string', maxLength: 64 },
		component: { type: 'string', pattern: '^[A-Za-z0-9._-]+\\.wasm$' },
		client: {
			type: 'object',
			additionalProperties: false,
			required: ['apiVersion', 'entry'],
			properties: {
				apiVersion: { const: 1 },
				entry: { type: 'string' },
				load: { type: 'object', additionalProperties: false, properties: { signedIn: loadTime, signedOut: loadTime } },
				pages: {
					type: 'array',
					maxItems: BUDGET.client.pages,
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['path'],
						properties: {
							path: pagePath, replace: { type: 'boolean' }, alternatives: { type: 'array', maxItems: BUDGET.client.alternatives, items: pagePath }, titles: titleKeys,
							navigation: {
								type: 'object',
								additionalProperties: false,
								properties: { before: { type: 'string', maxLength: BUDGET.client.navKeyChars, pattern: '^[A-Za-z][A-Za-z0-9_-]*$' }, policies: policyNames },
							},
						},
					},
				},
				widgets: {
					type: 'array',
					maxItems: BUDGET.client.widgets,
					items: {
						type: 'object',
						additionalProperties: false,
						required: ['name'],
						// What the client takes as the name of a widget
						properties: { name: { type: 'string', pattern: '^[A-Za-z0-9_.-]{1,64}$' }, titles: titleKeys, page: pagePath, policies: policyNames },
					},
				},
				timelineButton: { type: 'object', additionalProperties: false, properties: { policies: policyNames } },
				uses: { type: 'array', maxItems: CLIENT_USES.length, uniqueItems: true, items: { enum: CLIENT_USES } },
				coreApi: { type: 'array', maxItems: BUDGET.client.coreApi, items: { type: 'string', maxLength: 128, pattern: '^[A-Za-z0-9/_-]+$' } },
			},
		},
		config: { type: 'object' },
		requires: { type: 'array', maxItems: BUDGET.manifest.requires, items: { type: 'string' } },
		upstreams: {
			type: 'array',
			maxItems: BUDGET.manifest.upstreams,
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['name', 'defaultBaseUrl', 'timeoutMs'],
				properties: {
					name: { type: 'string' },
					baseUrlConfig: { type: 'string' },
					defaultBaseUrl: { type: 'string' },
					secretHeader: {
						type: 'object',
						additionalProperties: false,
						required: ['name', 'value'],
						properties: { name: { type: 'string' }, value: { type: 'string' } },
					},
					timeoutMs: { type: 'integer', minimum: 100, maximum: 30000 },
				},
			},
		},
		endpoints: {
			type: 'object',
			maxProperties: BUDGET.manifest.endpoints,
			additionalProperties: {
				type: 'object',
				additionalProperties: false,
				required: ['params'],
				properties: {
					requireCredential: { type: 'boolean' },
					requireModerator: { type: 'boolean' },
					requireAdmin: { type: 'boolean' },
					permission: { enum: ['read', 'write', 'write:admin'] },
					limit: {
						type: 'object',
						required: ['durationMs', 'max'],
						properties: { durationMs: { type: 'integer', minimum: 1 }, max: { type: 'integer', minimum: 1 } },
					},
					params: { type: 'object' },
					errors: {
						type: 'object',
						propertyNames: { pattern: '^[A-Z][A-Z0-9_]{0,63}$' },
						additionalProperties: {
							type: 'object',
							required: ['id', 'message'],
							properties: { id: { type: 'string' }, message: { type: 'string' } },
						},
					},
					unavailableError: { type: 'string' },
					whenDisabled: { enum: ['reject', 'run-if-configured', 'run'] },
					reachableForSec: { type: 'integer', minimum: 1, maximum: MAX_REACHABLE_SEC },
				},
			},
		},
		channels: objectOf({
			type: 'object',
			required: ['events'],
			properties: {
				requireCredential: { type: 'boolean' },
				events: objectOf({ type: 'object', required: ['filter'], properties: { filter: { enum: ['none', 'subject'] }, toOne: { type: 'boolean' } } }),
			},
		}),
		userEvents: objectOf({
			type: 'object',
			required: ['to'],
			properties: { to: { type: 'array', items: { enum: rangesFor('address') } } },
		}),
		policies: objectOf({
			type: 'object',
			required: ['type', 'default', 'aggregate'],
			properties: { type: { enum: ['boolean', 'integer'] }, default: {}, aggregate: { enum: ['any', 'all', 'max', 'min'] } },
		}),
		moderationLogTypes: { type: 'array', maxItems: BUDGET.manifest.moderationLogTypes, items: { type: 'string', pattern: localName } },
		achievements: {
			type: 'array',
			maxItems: BUDGET.manifest.achievements,
			items: {
				type: 'object',
				additionalProperties: false,
				required: ['name', 'image', 'frame'],
				properties: {
					name: { type: 'string', pattern: localName },
					image: { type: 'string', maxLength: 256 },
					background: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', pattern: '^#[0-9a-fA-F]{6}$' } },
					frame: { enum: ['bronze', 'silver', 'gold', 'platinum'] },
				},
			},
		},
		// NOTE: an interval beyond 2^31 ms would make `setInterval` fire continuously
		timers: objectOf({ type: 'object', required: ['intervalSec'], properties: { intervalSec: { type: 'integer', minimum: 1, maximum: 86400 } } }, BUDGET.manifest.timers),
		subscribes: { type: 'array', maxItems: Object.keys(CORE_EVENTS).length, items: { enum: Object.keys(CORE_EVENTS) } },
		userSettings: { type: 'object' },
	},
};

const validateManifest = new Ajv({ strict: false }).compile(manifestSchema);

const fieldAt = (schema: ValueSchema | undefined, path: string): ValueSchema | undefined =>
	path.split('.').reduce<ValueSchema | undefined>((field, key) => field?.properties && Object.hasOwn(field.properties, key) ? field.properties[key] : undefined, schema);

export function isPlainHttpUrl(value: string): boolean {
	try {
		const url = new URL(value);
		return (url.protocol === 'http:' || url.protocol === 'https:') && !url.username && !url.password;
	} catch {
		return false;
	}
}

type Upstream = NonNullable<PluginManifest['upstreams']>[number];

const valueAt = (object: unknown, path: string): unknown =>
	path.split('.').reduce<unknown>((value, key) => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined, object);

/**
 * Where requests of an upstream go, and its secret header with them: the URL in the config (the manifest's
 * default with the admin's value on top), or `defaultBaseUrl` when that is empty. The list shown to admins
 * and the requests both use this.
 */
export function upstreamBase(upstream: Upstream, config: unknown): string {
	const configured = upstream.baseUrlConfig == null ? undefined : valueAt(config, upstream.baseUrlConfig);
	return typeof configured === 'string' && configured !== '' ? configured : upstream.defaultBaseUrl;
}

const secretPathsIn = (template: string): string[] => [...template.matchAll(/\{([\w.]+)\}/g)].map(([, path]) => path);

/** Every place a plugin can send requests to, with `config` as it would be used now */
export function outboundOf(manifest: PluginManifest, config: unknown) {
	return (manifest.upstreams ?? []).map(upstream => ({
		upstream: upstream.name,
		sendsTo: upstreamBase(upstream, config),
		/** The admin can change the destination with this config field; the secrets go wherever it points */
		setting: upstream.baseUrlConfig ?? null,
		whenSettingIsEmpty: upstream.defaultBaseUrl,
		secretHeader: upstream.secretHeader?.name ?? null,
		secretsSentThere: secretPathsIn(upstream.secretHeader?.value ?? ''),
	}));
}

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

/** What the admin is shown about the screen side before approving it: no contents and no paths of the server */
export function clientSummaryOf(manifest: PluginManifest) {
	if (manifest.client == null) return null;
	const files = pluginFiles(manifest).client;
	return {
		entry: manifest.client.entry,
		// Only where declared, so that the list of other plugins is as before
		...(manifest.client.load === undefined ? {} : { load: manifest.client.load }),
		pages: manifest.client.pages ?? [],
		// Only where declared, so that the list of other plugins is as before
		...(manifest.client.widgets === undefined ? {} : { widgets: manifest.client.widgets }),
		...(manifest.client.timelineButton === undefined ? {} : { timelineButton: manifest.client.timelineButton }),
		uses: manifest.client.uses ?? [],
		coreApi: manifest.client.coreApi ?? [],
		files: [...files],
		fileCount: files.length,
		totalBytes: files.reduce((total, file) => total + file.size, 0),
	};
}

export type PluginBootEntry = ReturnType<typeof bootEntryOf>;

/**
 * What every visitor is told about an approved plugin that has a screen (`pluginClients` of `meta`): what a
 * client needs to start it. No words of `_manifest` and no list of files, whose size is up to the plugin.
 */
export function bootEntryOf(manifest: PluginManifest, client: PluginClient, state: 'on' | 'off', placement: PluginPlacement, pages = client.pages ?? [], order?: number) {
	return {
		id: manifest.id,
		version: manifest.version,
		digest: approvalSubject(manifest).digest,
		state,
		icon: manifest.icon ?? null,
		apiVersion: client.apiVersion,
		entry: client.entry,
		...(client.load === undefined ? {} : { load: client.load }),
		pages: pages.map(page => bootPageOf(page, placement)),
		uses: client.uses ?? [],
		coreApi: client.coreApi ?? [],
		// Only where declared, so that the meta and documents of other plugins are as before
		...(client.widgets === undefined ? {} : { widgets: client.widgets.map(widget => bootWidgetOf(widget, placement)) }),
		...(client.timelineButton === undefined ? {} : { timelineButton: client.timelineButton }),
		...(manifest.achievements === undefined ? {} : { achievements: manifest.achievements }),
		// Only once an admin has put the plugins in order
		...(order === undefined ? {} : { order }),
	};
}

/** What a loaded plugin adds to the totals of the server */
function takenBy(manifest: PluginManifest): Totals {
	const files = pluginFiles(manifest);
	const held = [...files.held.client.values(), ...files.held.locales.values()];
	return {
		heldBytes: held.reduce((total, content) => total + content.length, 0),
		listBytes: Buffer.byteLength(JSON.stringify([approvalSubject(manifest).declaration, manifest.config ?? null, clientSummaryOf(manifest), files.texts])),
		// Also while the server does not serve screens, so that what loads does not depend on that
		bootBytes: manifest.client == null ? 0 : Buffer.byteLength(htmlSafeJsonStringify(bootEntryOf(manifest, manifest.client, 'off', longestPlacement(manifest), undefined, isOrdered(manifest) ? BUDGET.client.ordered - 1 : undefined))),
	};
}

const EMOJI_IMAGE = /^\/fluent-emoji\/([0-9a-f]+(?:-[0-9a-f]+)*\.png)$/;

/** Whether an image of an achievement is there to be sent: an emoji of core, or an image below `client/` */
function hasImage(image: string, files: PluginFiles): boolean {
	const emoji = EMOJI_IMAGE.exec(image)?.[1];
	if (emoji !== undefined) return fs.existsSync(resolve(repositoryDir(), 'packages/backend/node_modules/@misskey-dev/emoji-assets/built/fluent-emoji', emoji));
	return /\.(png|webp|svg)$/.test(image) && files.client.some(file => file.name === image);
}

/** Why the parts of a plugin do not fit together, or null */
function partsProblem(manifest: PluginManifest, files: PluginFiles): string | null {
	const client = manifest.client;
	// Its titles and descriptions reach browsers with the screen
	if (client == null && manifest.achievements !== undefined) return '"achievements" need a "client"';
	if (client == null) return files.client.length > 0 ? 'there is a client directory but the manifest has no "client"' : null;
	if (!client.entry.endsWith('.js') || !files.client.some(file => file.name === client.entry)) return `client.entry "${client.entry}" is not a .js file under client/`;
	// In the language that every other one falls back to (see `languageChain`), so that each client has a word
	const base = files.sha256['locale.ja-JP.json'] === undefined ? 'en-US' : 'ja-JP';
	const names = files.texts[base]?.names;
	const unnamed = [...client.pages ?? [], ...client.widgets ?? []].flatMap(part => part.titles ?? [])
		.find(key => !(isObject(names) && Object.hasOwn(names, key) && typeof names[key] === 'string' && names[key] !== ''));
	if (unnamed !== undefined) return `titles: ${JSON.stringify(unnamed)} is not in _manifest.names of locale.${base}.json`;
	const lost = (manifest.achievements ?? []).find(achievement => !hasImage(achievement.image, files));
	if (lost !== undefined) return `achievements: "${lost.name}": there is no image ${JSON.stringify(lost.image)}`;
	return null;
}

/** A description is written in one place: the manifest, or the locale files */
function descriptionProblem(manifest: PluginManifest, files: PluginFiles): string | null {
	if (manifest.description === undefined) return null;
	const language = Object.keys(files.texts).find(key => files.texts[key].description !== undefined);
	return language === undefined ? null : `description is in both manifest.json and locale.${language}.json`;
}

function loadProblem(manifest: PluginManifest): string | null {
	for (const [who, times] of [['signedIn', LOAD_TIMES], ['signedOut', SIGNED_OUT_LOAD_TIMES]] as const) {
		const time = manifest.client?.load?.[who];
		if (time !== undefined && !(times as readonly string[]).includes(time)) return `client.load.${who}: ${JSON.stringify(time)} is not one of ${times.join(', ')}`;
	}
	return null;
}

/** Only a policy that says yes or no, and that this manifest declares, can decide whom a part is shown to */
function shownToProblem(manifest: PluginManifest): string | null {
	const listed = [
		...(manifest.client?.pages ?? []).flatMap(page => (page.navigation?.policies ?? []).map(name => ({ where: 'client.pages', name }))),
		...(manifest.client?.widgets ?? []).flatMap(widget => (widget.policies ?? []).map(name => ({ where: 'client.widgets', name }))),
		...(manifest.client?.timelineButton?.policies ?? []).map(name => ({ where: 'client.timelineButton', name })),
	];
	const declared = manifest.policies ?? {};
	const bad = listed.find(({ name }) => !Object.hasOwn(declared, name) || declared[name].type !== 'boolean');
	return bad === undefined ? null : `${bad.where}: policies: "${bad.name}" is not a boolean policy that the manifest declares`;
}

/**
 * Why a manifest that has the right shape still cannot work, or null. This runs at boot for plugins nobody
 * has approved, so it only looks at the manifest's shape, in time linear in its size: no schema is compiled
 * and no value is validated against one (see `plugin-validators.ts`).
 */
function inconsistency(manifest: PluginManifest): string | null {
	for (const [name, endpoint] of Object.entries(manifest.endpoints ?? {})) {
		const problem = schemaProblem(endpoint.params, 'params');
		if (problem != null) return `endpoint "${name}": invalid params: ${problem}`;
		if (endpoint.unavailableError != null && !Object.hasOwn(endpoint.errors ?? {}, endpoint.unavailableError)) {
			return `endpoint "${name}": unavailableError is not one of its errors`;
		}
		// Reading must not make someone reachable: a screen that merely opens would collect every visitor
		if (endpoint.reachableForSec != null && !(endpoint.requireCredential && endpoint.permission === 'write')) {
			return `endpoint "${name}": reachableForSec needs a signed-in \`write\` endpoint`;
		}
	}
	const paths = new Set<string>();
	// Alternatives are paths like any other, and none may be offered twice, or a plugin could collide with itself
	for (const path of (manifest.client?.pages ?? []).flatMap(pathsOf)) {
		// A client would read it as another site
		if (path.startsWith('//')) return `client.pages: ${JSON.stringify(path)} starts with "//"`;
		// A browser reads `\` as `/`, so `/\example.com` is another site too
		if (path.includes('\\')) return `client.pages: ${JSON.stringify(path)} has a backslash`;
		if (CONTROL_CHARACTER.test(path)) return `client.pages: ${JSON.stringify(path)} has a control character`;
		// The router of the client drops empty parts: `/a/` and `/a//b` are its `/a` and `/a/b`, but as text they
		// would pass as other paths than those of another plugin
		if (path !== '/' && path.endsWith('/')) return `client.pages: ${JSON.stringify(path)} ends with "/"`;
		if (path.includes('//')) return `client.pages: ${JSON.stringify(path)} has "//"`;
		if (paths.has(path)) return `client.pages: ${JSON.stringify(path)} is listed twice`;
		paths.add(path);
	}
	const widgets = new Set<string>();
	for (const { name, page } of manifest.client?.widgets ?? []) {
		if (widgets.has(name)) return `client.widgets: "${name}" is declared twice`;
		widgets.add(name);
		if (page !== undefined && !(manifest.client?.pages ?? []).some(declared => declared.path === page)) return `client.widgets: "${name}": page ${JSON.stringify(page)} is not the path of one of client.pages`;
	}
	const unfit = loadProblem(manifest) ?? shownToProblem(manifest);
	if (unfit != null) return unfit;
	const achievements = new Set<string>();
	for (const { name } of manifest.achievements ?? []) {
		if (achievements.has(name)) return `achievements: "${name}" is declared twice`;
		achievements.add(name);
	}
	for (const [name, policy] of Object.entries(manifest.policies ?? {})) {
		const boolean = policy.type === 'boolean';
		if (boolean ? typeof policy.default !== 'boolean' : !Number.isSafeInteger(policy.default)) return `policy "${name}": default is not of type ${policy.type}`;
		if (boolean !== (policy.aggregate === 'any' || policy.aggregate === 'all')) return `policy "${name}": aggregate "${policy.aggregate}" does not fit type ${policy.type}`;
	}
	for (const what of ['config', 'userSettings'] as const) {
		const problem = manifest[what] == null ? null : schemaProblem(manifest[what], what);
		if (problem != null) return `${what}: invalid schema: ${problem}`;
	}
	if (manifest.userSettings != null && (manifest.userSettings as ValueSchema).properties == null) return 'userSettings: must be an object schema with properties';
	const config = (manifest.config ?? {}) as ValueSchema;
	const missing = (manifest.requires ?? []).find(path => fieldAt(config, path) == null);
	if (missing != null) return `requires: "${missing}" is not a config field`;
	const secrets = new Set(secretFields(config).map(field => field.path));
	const names = new Set<string>();
	for (const upstream of manifest.upstreams ?? []) {
		if (names.has(upstream.name)) return `upstream "${upstream.name}" is declared twice`;
		names.add(upstream.name);
		if (!isPlainHttpUrl(upstream.defaultBaseUrl)) return `upstream "${upstream.name}": defaultBaseUrl is not a plain http(s) URL`;
		if (upstream.baseUrlConfig != null && fieldAt(config, upstream.baseUrlConfig)?.type !== 'string') return `upstream "${upstream.name}": baseUrlConfig is not a string config field`;
		if (upstream.secretHeader != null && FORBIDDEN_HEADERS.has(upstream.secretHeader.name.toLowerCase())) return `upstream "${upstream.name}": the header "${upstream.secretHeader.name}" cannot carry a secret`;
		for (const path of secretPathsIn(upstream.secretHeader?.value ?? '')) {
			if (!secrets.has(path)) return `upstream "${upstream.name}": "${path}" is not a secret config field`;
		}
	}
	return null;
}

const byName = <T extends { name: string }>(items: T[]): T[] => items.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function declarationOf(manifest: PluginManifest, componentSha256: string | undefined, files: Readonly<Record<string, string>>): PluginDeclaration {
	const config = (manifest.config ?? {}) as ValueSchema;
	const endpoints = Object.entries(manifest.endpoints ?? {});
	const channels = Object.entries(manifest.channels ?? {});
	const permissions = [
		...endpoints.flatMap(([, endpoint]) => endpoint.permission ? [`${endpoint.permission}:plugin:${manifest.id}`] : []),
		...channels.flatMap(([, channel]) => channel.requireCredential ? [`read:plugin:${manifest.id}`] : []),
	];
	return {
		manifest: Object.fromEntries(Object.entries(manifest).filter(([key]) => !DESCRIPTIVE_FIELDS.includes(key))),
		...(componentSha256 === undefined ? {} : { componentSha256 }),
		...(Object.keys(files).length === 0 ? {} : { files: { ...files } }),
		upstreams: byName((manifest.upstreams ?? []).map(upstream => {
			const configured = upstream.baseUrlConfig == null ? undefined : fieldAt(config, upstream.baseUrlConfig)?.default;
			return {
				name: upstream.name,
				baseUrl: typeof configured === 'string' && configured !== '' ? configured : upstream.defaultBaseUrl,
				defaultBaseUrl: upstream.defaultBaseUrl,
				baseUrlConfig: upstream.baseUrlConfig ?? null,
				secretHeader: upstream.secretHeader ?? null,
				timeoutMs: upstream.timeoutMs,
			};
		})),
		secrets: secretFields(config),
		permissions: [...new Set(permissions)].sort(),
		endpoints: byName(endpoints.map(([name, endpoint]) => ({
			name,
			requireCredential: endpoint.requireCredential ?? false,
			requireModerator: endpoint.requireModerator ?? false,
			requireAdmin: endpoint.requireAdmin ?? false,
			permission: endpoint.permission ?? null,
			whenDisabled: endpoint.whenDisabled ?? 'reject',
			reachableForSec: endpoint.reachableForSec ?? null,
		}))),
		channels: byName(channels.map(([name, channel]) => ({
			name,
			requireCredential: channel.requireCredential ?? false,
			// Listed only where it is declared, so that the list of other plugins is as before
			events: byName(Object.entries(channel.events).map(([event, { filter, toOne }]) => ({ name: event, filter, ...(toOne === true ? { toOne } : {}) }))),
		}))),
		userEvents: byName(Object.entries(manifest.userEvents ?? {}).map(([name, event]) => ({ name, to: [...event.to].sort() }))),
		policies: byName(Object.entries(manifest.policies ?? {}).map(([name, policy]) => ({ name, type: policy.type, default: policy.default, aggregate: policy.aggregate }))),
		moderationLogTypes: [...manifest.moderationLogTypes ?? []].sort(),
		...(manifest.achievements === undefined ? {} : { achievements: manifest.achievements.map(achievement => achievement.name) }),
		timers: byName(Object.entries(manifest.timers ?? {}).map(([name, { intervalSec }]) => ({ name, intervalSec }))),
		subscribes: [...manifest.subscribes ?? []].sort(),
		userSettings: manifest.userSettings ?? null,
	};
}

export type ApprovalSubject = { declaration: PluginDeclaration; digest: string };

/** Of the component each loaded manifest came with: approving a manifest approves these bytes */
const componentHashes = new WeakMap<PluginManifest, string>();
const approvalSubjects = new WeakMap<PluginManifest, ApprovalSubject>();
/** Set for every manifest that was loaded: approving a manifest approves these files too */
const loadedFiles = new WeakMap<PluginManifest, PluginFiles>();

export function pluginFiles(manifest: PluginManifest): PluginFiles {
	const files = loadedFiles.get(manifest);
	if (files == null) throw new Error(`plugin "${manifest.id}" was not loaded from disk`);
	return files;
}

export function componentHash(manifest: PluginManifest): string {
	const hash = componentHashes.get(manifest);
	if (hash == null) throw new Error(`plugin "${manifest.id}" was not loaded from disk`);
	return hash;
}

export function approvalSubject(manifest: PluginManifest): ApprovalSubject {
	let subject = approvalSubjects.get(manifest);
	if (subject == null) {
		const files = pluginFiles(manifest);
		const declaration = declarationOf(manifest, manifest.component == null ? undefined : componentHash(manifest), files.sha256);
		// NOTE: what is left out above is left out of the digest too, so a plugin without it keeps its digest
		const approved = { manifest: declaration.manifest, componentSha256: declaration.componentSha256, files: declaration.files };
		subject = { declaration, digest: createHash('sha256').update(canonicalJson(approved)).digest('hex') };
		approvalSubjects.set(manifest, subject);
	}
	return subject;
}

/** The files that were added, removed or changed since the approval, sorted by name */
export function changedFiles(approved: unknown, current: PluginDeclaration): string[] {
	const before = (approved as Partial<PluginDeclaration> | null)?.files ?? {};
	const after = current.files ?? {};
	return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]).sort();
}

/** Which parts of an approved manifest (or the component, or the files) are different now */
export function changedParts(approved: unknown, current: PluginDeclaration): string[] {
	const before = (approved ?? {}) as Partial<PluginDeclaration>;
	// Approved by an earlier version of the host, which did not keep the manifest
	if (before.manifest == null) return ['manifest'];
	const keys = new Set([...Object.keys(before.manifest), ...Object.keys(current.manifest)]);
	const changed = [...keys].filter(key => canonicalJson(before.manifest![key] ?? null) !== canonicalJson(current.manifest[key] ?? null));
	if (before.componentSha256 !== current.componentSha256) changed.push('componentSha256');
	if (changedFiles(approved, current).length > 0) changed.push('files');
	return changed;
}

/** The directory with `packages` in it, above this file */
export function repositoryDir(): string {
	let dir = dirname(fileURLToPath(import.meta.url));
	while (!fs.existsSync(resolve(dir, 'packages'))) {
		const parent = dirname(dir);
		if (parent === dir) break;
		dir = parent;
	}
	return dir;
}

export function pluginsDir(): string {
	if (process.env.HONIPLUG_PLUGINS_DIR) return resolve(process.env.HONIPLUG_PLUGINS_DIR);
	return resolve(repositoryDir(), 'plugins');
}

/** The directory of the cache: the one `HONIPLUG_CACHE_DIR` names, else one beside the plugins */
export function pluginCacheRoot(pluginsDir: string): string {
	const named = process.env.HONIPLUG_CACHE_DIR;
	// An empty value names nothing
	return resolve(named != null && named !== '' ? named : `${dirname(pluginsDir)}/.plugin-cache`);
}

/** Ids that would read as part of the server itself */
const RESERVED_IDS = ['admin', 'api', 'core', 'i', 'meta', 'plugin', 'plugins', 'system'];
let coreNames: ReadonlySet<string> = new Set();
const reservedError = (name: string) => `invalid manifest: the id "${name}" is reserved by the server`;

/** Reads a regular file of at most `maxBytes`: not a link, and not something that never ends like a FIFO */
function readBounded(path: string, maxBytes: number, what: string): Buffer {
	const found = fs.lstatSync(path);
	if (!found.isFile()) throw new Error(`${what} must be a regular file, not a link or anything else`);
	if (found.size > maxBytes) throw new Error(`${what} is larger than ${maxBytes} bytes`);
	return fs.readFileSync(path);
}

/** The list shows this: a message of the file system would name where the server keeps its plugins */
const withoutServerPaths = (err: unknown, dir: string): string =>
	(err instanceof Error ? err.message : String(err)).replaceAll(`${dir}/`, '').replaceAll(dir, '.');

/** `used` is what the plugins loaded before this one take together; what this one takes is added */
function loadOne(dir: string, name: string, used: Totals): InstalledPlugin {
	const fail = (error: string): InstalledPlugin => ({ id: name, dir, manifest: null, error });
	try {
		const manifest = JSON.parse(readBounded(resolve(dir, 'manifest.json'), BUDGET.manifest.bytes, 'manifest.json').toString('utf8')) as PluginManifest;
		const oversized = declarationProblem(manifest);
		if (oversized != null) return fail(`invalid manifest: ${oversized}`);
		if (!validateManifest(manifest)) {
			const first = validateManifest.errors?.[0];
			return fail(`invalid manifest: ${first?.instancePath} ${first?.message}`);
		}
		// The directory name is the id, so two plugins cannot claim the same namespace
		if (manifest.id !== name) return fail(`invalid manifest: id must equal the directory name "${name}"`);
		if (RESERVED_IDS.includes(name) || coreNames.has(name)) return fail(reservedError(name));
		// NOTE: endpoints live below the plugin's own path, so a plugin cannot take or imitate a core endpoint
		const foreign = Object.keys(manifest.endpoints ?? {}).find(endpoint =>
			!(endpoint.startsWith(`${name}/`) || endpoint.startsWith(`admin/${name}/`)) || !/^[a-zA-Z0-9/-]+$/.test(endpoint));
		if (foreign != null) return fail(`invalid manifest: endpoint "${foreign}" is outside "${name}/" and "admin/${name}/"`);
		const unguarded = Object.entries(manifest.endpoints ?? {}).find(([endpoint, declared]) =>
			endpoint.startsWith('admin/') && !declared.requireModerator && !declared.requireAdmin);
		if (unguarded != null) return fail(`invalid manifest: endpoint "${unguarded[0]}" must require a moderator or an administrator`);
		if (manifest.component == null) {
			if (manifest.client == null) return fail('invalid manifest: it needs a "component", a "client" or both');
			const serverSide = COMPONENT_FIELDS.find(field => manifest[field] !== undefined);
			if (serverSide !== undefined) return fail(`invalid manifest: "${serverSide}" needs a "component"`);
		}
		if (manifest.component != null && !fs.existsSync(resolve(dir, manifest.component))) return fail(`component not found: ${manifest.component}`);
		const problem = inconsistency(manifest);
		if (problem != null) return fail(`invalid manifest: ${problem}`);
		if (manifest.component != null) {
			componentHashes.set(manifest, createHash('sha256').update(readBounded(resolve(dir, manifest.component), BUDGET.manifest.componentBytes, manifest.component)).digest('hex'));
		}
		let files: PluginFiles;
		try {
			files = readPluginFiles(dir);
		} catch (err) {
			return fail(`invalid plugin: ${withoutServerPaths(err, dir)}`);
		}
		const unfit = partsProblem(manifest, files) ?? descriptionProblem(manifest, files);
		if (unfit != null) return fail(`invalid plugin: ${unfit}`);
		loadedFiles.set(manifest, files);
		// Inside the `try`, like the rest: one plugin never stops the server
		const tooMuch = totalsProblem(used, takenBy(manifest));
		if (tooMuch != null) return fail(`not loaded: ${tooMuch}`);
		return { id: name, dir, manifest, error: null };
	} catch (err) {
		return fail(`invalid manifest: ${withoutServerPaths(err, dir)}`);
	}
}

/** One plugin directory as the server would load it, apart from the others: for a tool that is given directories */
export function loadPluginDirectory(dir: string): InstalledPlugin {
	const path = resolve(dir);
	return loadOne(path, basename(path), { heldBytes: 0, listBytes: 0, bootBytes: 0 });
}

let installed: readonly InstalledPlugin[] | null = null;
let allowClientCode = false;

/**
 * Whether this server sends the code of plugin screens to browsers. Only the environment of the server says
 * so, read when the plugins are: no screen or endpoint of the server can turn it on.
 */
export const clientCodeAllowed = (): boolean => allowClientCode;

export function reloadInstalledPlugins(): readonly InstalledPlugin[] {
	const root = pluginsDir();
	allowClientCode = ['1', 'true'].includes(process.env.HONIPLUG_ALLOW_CLIENT_CODE ?? '');
	const used: Totals = { heldBytes: 0, listBytes: 0, bootBytes: 0 };
	installed = fs.existsSync(root)
		? fs.readdirSync(root, { withFileTypes: true })
			.filter(entry => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
			// Which plugins the totals leave out must not depend on the file system
			.sort((a, b) => a.name < b.name ? -1 : 1)
			.map((entry): InstalledPlugin => entry.isDirectory()
				? loadOne(resolve(root, entry.name), entry.name, used)
				// Said, so that an admin does not wonder why the plugin is missing
				: { id: entry.name, dir: resolve(root, entry.name), manifest: null, error: 'a symbolic link is not loaded: put the directory itself here' })
		: [];
	return installed;
}

export function installedPlugins(): readonly InstalledPlugin[] {
	return installed ?? reloadInstalledPlugins();
}

/** `names` is the first path segment of every core endpoint: a plugin with such an id is not loaded */
export function reserveIds(names: Iterable<string>): readonly InstalledPlugin[] {
	coreNames = new Set(names);
	installed = installedPlugins().map(plugin => plugin.manifest != null && coreNames.has(plugin.id)
		? { id: plugin.id, dir: plugin.dir, manifest: null, error: reservedError(plugin.id) }
		: plugin);
	return installed;
}

//#region Role policies

export type PluginRolePolicy = { key: string; default: boolean | number; aggregate: 'any' | 'all' | 'max' | 'min' };

let activeProvider: (() => Promise<ReadonlySet<string>>) | null = null;

/** HoniPlug says which plugins are approved and turned on; without it none are */
export function setActivePluginProvider(provider: () => Promise<ReadonlySet<string>>): void {
	activeProvider = provider;
}

export async function activePluginIds(): Promise<ReadonlySet<string>> {
	return activeProvider != null && installedPlugins().length > 0 ? await activeProvider() : new Set();
}

export function pluginRolePolicies(pluginIds: ReadonlySet<string>): PluginRolePolicy[] {
	return installedPlugins().filter(plugin => pluginIds.has(plugin.id)).flatMap(plugin => Object.entries(plugin.manifest?.policies ?? {}).map(([name, policy]) => ({
		key: `${plugin.id}:${name}`,
		default: policy.default,
		aggregate: policy.aggregate,
	})));
}

// NOTE: core policy names never contain `:`, plugin ones are `<id>:<name>`
const isShown = (key: string, shown: readonly PluginRolePolicy[]) => !key.includes(':') || shown.some(policy => policy.key === key);

/** Stored policy values without those of plugins that are not active. Where nothing is stored, there is nothing to leave out */
export function withoutHiddenPolicies<T>(stored: Record<string, T> | undefined, shown: readonly PluginRolePolicy[]): Record<string, T> | undefined {
	return stored && Object.fromEntries(Object.entries(stored).filter(([key]) => isShown(key, shown)));
}

/** The server's base policies as shown to clients and admins: with those of active plugins only */
export async function shownBasePolicies<T extends Record<string, unknown>>(defaults: T, stored: Record<string, unknown>): Promise<T> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...defaults, ...Object.fromEntries(shown.map(policy => [policy.key, policy.default])), ...withoutHiddenPolicies(stored, shown) };
}

/** A role's policies as shown to admins: active plugin ones are filled in like core ones, others are left out */
export async function shownRolePolicies<T>(stored: Record<string, T>, unset: (value: boolean | number) => T): Promise<Record<string, T>> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...Object.fromEntries(shown.map(policy => [policy.key, unset(policy.default)])), ...withoutHiddenPolicies(stored, shown) };
}

/** When an admin replaces stored policies, keeps the values the admin could not see */
export async function keepHiddenPolicies<T>(before: Record<string, T>, next: Record<string, T>): Promise<Record<string, T>> {
	const shown = pluginRolePolicies(await activePluginIds());
	return { ...Object.fromEntries(Object.entries(before).filter(([key]) => !isShown(key, shown))), ...next };
}

//#endregion

//#region Achievements

/** Whether `<id>:<name>` is declared by a plugin that is approved and turned on */
export async function isActivePluginAchievement(name: string): Promise<boolean> {
	const active = await activePluginIds();
	return installedPlugins().some(plugin => active.has(plugin.id) && (plugin.manifest?.achievements ?? []).some(achievement => `${plugin.id}:${achievement.name}` === name));
}

//#endregion

export function aggregatePluginPolicy(how: PluginRolePolicy['aggregate'], values: unknown[]): boolean | number {
	switch (how) {
		case 'any': return values.some(value => value === true);
		case 'all': return values.every(value => value === true);
		case 'max': return Math.max(...values as number[]);
		case 'min': return Math.min(...values as number[]);
	}
}
