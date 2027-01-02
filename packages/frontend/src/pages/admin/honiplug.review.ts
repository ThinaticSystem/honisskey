/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What an admin reads before approving a plugin: each thing that its manifest asks for

import type * as Misskey from 'misskey-js';
import { fieldsOf } from './honiplug.config.js';
import { wordOf } from './honiplug.words.js';
import { i18n } from '@/i18n.js';

type Plugin = Misskey.entities.HoniPlugForAdmin;
type Endpoint = NonNullable<NonNullable<Misskey.entities.HoniPlugManifest['server']>['endpoints']>[string];

const compact = (...lines: (string | null | undefined | false)[]) => lines.filter(line => typeof line === 'string' && line !== '') as string[];

const withWords = (name: string, words: string | null) => words == null ? name : `${words} (${name})`;

function callersOf({ requireAdmin, requireModerator, requireCredential }: Endpoint): string {
	const words = i18n.ts._honiplug._callers;
	return requireAdmin ? words.admin : requireModerator ? words.moderator : requireCredential ? words.user : words.anyone;
}

export function reviewOf(plugin: Plugin): { label: string; lines: string[]; }[] {
	const labels = i18n.ts._honiplug._review;
	const { client, server, policies = {}, achievements = [] } = plugin.manifest!;
	const { endpoints = {}, channels = {}, userEvents = {}, subscribes = [], timers = {}, upstreams = [], moderationLogTypes = [] } = server ?? {};
	const say = (...path: string[]) => wordOf(plugin, ...path);

	const permissions = new Set(Object.values(endpoints).flatMap(({ permission }) => permission == null ? [] : [`${permission}:honiplug:${plugin.id}`]));
	const readable = fieldsOf(plugin).filter(({ schema }) => schema.secret && schema.readable);

	return [
		{ label: labels.outbound, lines: upstreams.map(({ baseUrl, headers = {} }) => compact(baseUrl, Object.keys(headers).join(', ')).join(' + ')) },
		{ label: labels.secrets, lines: readable.map(({ path, label }) => withWords(path, label)) },
		{ label: labels.endpoints, lines: Object.entries(endpoints).map(([name, endpoint]) => `${name}: ${callersOf(endpoint)}`) },
		{ label: labels.permissions, lines: [...permissions].map(permission => withWords(permission, say('permissions', permission))) },
		{ label: labels.receives, lines: subscribes },
		{ label: labels.sends, lines: [...Object.keys(channels), ...Object.keys(userEvents)] },
		{ label: labels.timers, lines: Object.entries(timers).map(([name, { intervalSec }]) => `${name}: ${intervalSec}s`) },
		{ label: labels.runsWhenDisabled, lines: Object.entries(endpoints).filter(([, { whenDisabled = 'reject' }]) => whenDisabled !== 'reject').map(([name]) => name) },
		{ label: labels.policies, lines: Object.keys(policies).map(name => withWords(name, say('policies', name))) },
		{ label: labels.achievements, lines: achievements.map(({ name }) => withWords(name, say('achievements', name, 'title'))) },
		{ label: labels.moderationLogs, lines: moderationLogTypes.map(name => withWords(name, say('moderationLogTypes', name))) },
		{ label: labels.screen, lines: compact(...(client?.pages ?? []).map(({ path }) => path), ...(client?.widgets ?? []).map(({ name }) => `${i18n.ts.widgets}: ${name}`), client?.timelineButton != null && i18n.ts.timeline) },
		{ label: labels.uses, lines: (client?.uses ?? []).map(name => withWords(name, say('uses', name))) },
		{ label: labels.coreApi, lines: client?.coreApi ?? [] },
		{ label: labels.digest, lines: compact(plugin.digest) },
	].filter(({ lines }) => lines.length > 0);
}
