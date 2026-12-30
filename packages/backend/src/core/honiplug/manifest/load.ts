/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Loading one plugin from its directory. The place to look for why one is refused: the checks, in the order they are made,
// the first that finds something being the reason.
//
//    1. manifest.json can be read, is no larger than it may be, and is JSON (files.ts)
//    2. it is within the budget and has the shape of a manifest (shape.ts)
//    3. its id is the name of the directory, and no name of the server
//    4. its endpoints lie below its own path, and it has a side that can do what it declares (consistency.ts)
//    5. the file of the component is there
//    6. what it declares fits together (consistency.ts)
//    7. the component is no larger than it may be; the files of `client/` and the locale files are ones that are served
//       (files.ts)
//    8. the manifest and those files fit together
//    9. all plugins of the server together stay within their budget

import * as fs from 'node:fs';
import { resolve } from 'node:path';
import { htmlSafeJsonStringify } from '@/misc/json-stringify-html-safe.js';
import { BUDGET } from '../misc/budget.js';
import { sha256Of } from '../misc/digest.js';
import { messageOf } from '../misc/error.js';
import { isObject } from '../misc/json.js';
import { totalsProblem, type Totals } from '../misc/measure.js';
import { repositoryDir } from '../misc/repository-dir.js';
import { approvalSubject } from './approval.js';
import { endpointNamesProblem, inconsistency, sidesProblem } from './consistency.js';
import { keepBrought, pluginFiles, readContent, readPluginFiles, type PluginFiles } from './files.js';
import type { PluginManifest } from './manifest.js';
import { isOrdered, longestPlacement } from './placement.js';
import { bootEntryOf, clientSummaryOf } from './screen.js';
import { shapeProblem } from './shape.js';

export type InstalledPlugin =
	| { id: string; dir: string; manifest: PluginManifest; error: null }
	| { id: string; dir: string; manifest: null; error: string };

/** Ids that would read as part of the server itself */
const RESERVED_IDS = ['admin', 'api', 'core', 'i', 'meta', 'plugin', 'plugins', 'system'];
const EMOJI_IMAGE = /^\/fluent-emoji\/([0-9a-f]+(?:-[0-9a-f]+)*\.png)$/;

export const reservedError = (name: string) => `invalid manifest: the id "${name}" is reserved by the server`;

/**
 * `used` is what the plugins loaded before this one take together; what this one takes is added. `coreNames`: the first
 * path segment of every endpoint of core, as far as they are known
 */
export function loadPlugin(dir: string, name: string, used: Totals, coreNames: ReadonlySet<string>): InstalledPlugin {
	const fail = (error: string): InstalledPlugin => ({ id: name, dir, manifest: null, error });

	try {
		const manifest = JSON.parse(readContent(resolve(dir, 'manifest.json'), 'manifest.json', BUDGET.manifest.bytes).toString('utf8')) as PluginManifest;

		const misshapen = shapeProblem(manifest);
		if (misshapen != null) return fail(`invalid manifest: ${misshapen}`);

		// The directory name is the id, so two plugins cannot claim the same namespace
		if (manifest.id !== name) return fail(`invalid manifest: id must equal the directory name "${name}"`);
		if (RESERVED_IDS.includes(name) || coreNames.has(name)) return fail(reservedError(name));

		const misplaced = endpointNamesProblem(name, manifest) ?? sidesProblem(manifest);
		if (misplaced != null) return fail(`invalid manifest: ${misplaced}`);

		if (manifest.component != null && !fs.existsSync(resolve(dir, manifest.component))) return fail(`component not found: ${manifest.component}`);

		const inconsistent = inconsistency(manifest);
		if (inconsistent != null) return fail(`invalid manifest: ${inconsistent}`);

		const componentSha256 = manifest.component == null ? null
			: sha256Of(readContent(resolve(dir, manifest.component), manifest.component, BUDGET.manifest.componentBytes));

		let files: PluginFiles;
		try {
			files = readPluginFiles(dir);
		} catch (err) {
			return fail(`invalid plugin: ${withoutServerPaths(err, dir)}`);
		}

		const unfit = partsProblem(manifest, files) ?? descriptionProblem(manifest, files);
		if (unfit != null) return fail(`invalid plugin: ${unfit}`);

		keepBrought(manifest, files, componentSha256);

		// Inside the `try`, like the rest: one plugin never stops the server
		const tooMuch = totalsProblem(used, takenBy(manifest));
		if (tooMuch != null) return fail(`not loaded: ${tooMuch}`);

		return { id: name, dir, manifest, error: null };
	} catch (err) {
		return fail(`invalid manifest: ${withoutServerPaths(err, dir)}`);
	}
}

/** Why the parts of a plugin do not fit together, or null */
function partsProblem(manifest: PluginManifest, files: PluginFiles): string | null {
	const client = manifest.client;

	// Its titles and descriptions reach browsers with the screen
	if (client == null && manifest.achievements !== undefined) return '"achievements" need a "client"';
	if (client == null) return files.client.length > 0 ? 'there is a client directory but the manifest has no "client"' : null;
	if (!client.entry.endsWith('.js') || !files.client.some(file => file.name === client.entry)) {
		return `client.entry "${client.entry}" is not a .js file under client/`;
	}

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

/** Whether an image of an achievement is there to be sent: an emoji of core, or an image below `client/` */
function hasImage(image: string, files: PluginFiles): boolean {
	const emoji = EMOJI_IMAGE.exec(image)?.[1];
	if (emoji !== undefined) return fs.existsSync(resolve(repositoryDir(), 'packages/backend/node_modules/@misskey-dev/emoji-assets/built/fluent-emoji', emoji));
	return /\.(png|webp|svg)$/.test(image) && files.client.some(file => file.name === image);
}

/** What a loaded plugin adds to the totals of the server */
function takenBy(manifest: PluginManifest): Totals {
	const files = pluginFiles(manifest);
	const held = [...files.held.client.values(), ...files.held.locales.values()];
	const listed = [approvalSubject(manifest).declaration, manifest.config ?? null, clientSummaryOf(manifest), files.texts];
	const lastPlace = isOrdered(manifest) ? BUDGET.client.ordered - 1 : undefined;

	// Also while the server does not serve screens, so that what loads does not depend on that
	const booted = manifest.client == null ? null
		: bootEntryOf(manifest, manifest.client, 'off', longestPlacement(manifest), undefined, lastPlace);

	return {
		heldBytes: held.reduce((total, content) => total + content.length, 0),
		listBytes: Buffer.byteLength(JSON.stringify(listed)),
		bootBytes: booted === null ? 0 : Buffer.byteLength(htmlSafeJsonStringify(booted)),
	};
}

/** The list shows this: a message of the file system would name where the server keeps its plugins */
const withoutServerPaths = (err: unknown, dir: string): string =>
	messageOf(err).replaceAll(`${dir}/`, '').replaceAll(dir, '.');
