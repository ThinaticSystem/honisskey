/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a plugin brings besides its manifest and component: the files of its screen (`client/`) and its words
// (`locale.<language>.json`). The host lists them itself and reads each once, when it reads the manifest. What
// it can serve later is kept in memory: the very bytes whose hash is listed, so that the disk is not read again.

import * as fs from 'node:fs';
import { join } from 'node:path';
import { languages } from 'i18n/const';
import { BUDGET } from '../misc/budget.js';
import { sha256Of } from '../misc/digest.js';
import { isObject } from '../misc/json.js';
import { FORBIDDEN_KEYS, inputProblem } from '../misc/measure.js';
import type { PluginManifest } from './manifest.js';

export type ClientFile = { name: string; size: number; sha256: string };

export type PluginFiles = {
	/** Everything under `client/`, as `client/...`, sorted by name */
	client: readonly ClientFile[];
	/** By language, the `_manifest` group of each locale file that has one, as written */
	texts: Readonly<Record<string, Record<string, unknown>>>;
	/** Name to SHA-256 of every file under `client/` and of every locale file: part of what an admin approves */
	sha256: Readonly<Record<string, string>>;
	/**
	 * The bytes that were hashed: files of `client/` by name, and locale files of core's languages by language.
	 * They are what is served, so nothing may write into them.
	 */
	held: { client: ReadonlyMap<string, Buffer>; locales: ReadonlyMap<string, Buffer> };
};

/** One directory or file name. Nothing that needs quoting in a URL or means something in a path */
const NAME = /^[A-Za-z0-9._-]+$/;

/** The files of `client/` that are loaded, by their extension, and the type each is served as */
export const CLIENT_FILE_TYPES = {
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
} as const;
const EXTENSIONS = Object.keys(CLIENT_FILE_TYPES);

const LOCALE_FILE = /^locale\..*\.json$/s;
const LANGUAGE = /^locale\.([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)\.json$/;

const PIECE_BYTES = 64 * 1024;
export const CORE_LANGUAGES: ReadonlySet<string> = new Set(languages);

const quoted = (name: string): string => JSON.stringify(name.slice(0, BUDGET.client.pathChars));

/** Gives the pieces of a regular file of at most `maxBytes` to `take`. Does not follow a link or wait on a FIFO */
function readRegular(path: string, name: string, maxBytes: number, take: (piece: Buffer) => void): number {
	let file: number;
	try {
		file = fs.openSync(path, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
	} catch (err) {
		throw (err as NodeJS.ErrnoException).code === 'ELOOP' ? new Error(`${name} is a symbolic link`) : err;
	}

	try {
		if (!fs.fstatSync(file).isFile()) throw new Error(`${name} is not a regular file`);

		const buffer = Buffer.allocUnsafe(PIECE_BYTES);
		let size = 0;
		for (let read = fs.readSync(file, buffer, 0, PIECE_BYTES, null); read > 0; read = fs.readSync(file, buffer, 0, PIECE_BYTES, null)) {
			size += read;
			if (size > maxBytes) throw new Error(`${name} is larger than ${maxBytes} bytes`);
			take(buffer.subarray(0, read));
		}

		return size;
	} finally {
		fs.closeSync(file);
	}
}

/** The content of a regular file, as `readRegular` reads it */
export function readContent(path: string, name: string, maxBytes: number): Buffer {
	const pieces: Buffer[] = [];
	readRegular(path, name, maxBytes, piece => pieces.push(Buffer.from(piece)));
	return Buffer.concat(pieces);
}

/** Every file under `client/`, its content added to `held`. A link anywhere below the plugin's directory is refused */
function clientFiles(dir: string, held: Map<string, Buffer>): ClientFile[] {
	const limit = BUDGET.client;
	const root = fs.lstatSync(join(dir, 'client'), { throwIfNoEntry: false });
	if (root == null) return [];
	if (!root.isDirectory()) throw new Error('client must be a directory, not a link or anything else');

	const files: ClientFile[] = [];
	const pending = ['client'];
	let directories = 0;
	let totalBytes = 0;

	while (pending.length > 0) {
		const parent = pending.pop()!;

		// One entry at a time, so that a directory with very many is left at the limit
		const opened = fs.opendirSync(join(dir, parent));
		try {
			for (let entry = opened.readSync(); entry != null; entry = opened.readSync()) {
				const name = `${parent}/${entry.name}`;
				if (!NAME.test(entry.name)) throw new Error(`${quoted(name)}: a name may only have letters, digits, ".", "_" and "-"`);
				if (name.length > limit.pathChars) throw new Error(`${quoted(name)}: a path may have at most ${limit.pathChars} characters`);
				if (entry.isSymbolicLink()) throw new Error(`${name} is a symbolic link`);

				if (entry.isDirectory()) {
					if (++directories > limit.directories) throw new Error(`client has more than ${limit.directories} directories`);
					pending.push(name);
					continue;
				}

				if (!entry.isFile()) throw new Error(`${name} is not a regular file`);
				if (!EXTENSIONS.some(extension => entry.name.endsWith(extension))) throw new Error(`${name}: only ${EXTENSIONS.join(' ')} files are loaded`);
				if (files.length >= limit.files) throw new Error(`client has more than ${limit.files} files`);

				const content = readContent(join(dir, name), name, limit.fileBytes);
				totalBytes += content.length;
				if (totalBytes > limit.totalBytes) throw new Error(`the files of client are larger than ${limit.totalBytes} bytes together`);

				files.push({ name, size: content.length, sha256: sha256Of(content) });
				held.set(name, content);
			}
		} finally {
			opened.closeSync();
		}
	}

	return files.sort((a, b) => a.name < b.name ? -1 : 1);
}

/** Why a parsed locale is not nested objects with strings at the ends, or null. Its size is bounded already */
function wordsProblem(words: Record<string, unknown>): string | null {
	const pending: Record<string, unknown>[] = [words];
	while (pending.length > 0) {
		for (const [key, value] of Object.entries(pending.pop()!)) {
			if (FORBIDDEN_KEYS.has(key)) return `the key "${key}" is not allowed`;
			if (isObject(value)) pending.push(value);
			else if (typeof value !== 'string') return `the value of ${quoted(key)} is not a string`;
		}
	}

	return null;
}

/** One locale file: its content, the hash of that and the words the host shows itself */
function localeOf(dir: string, name: string): { content: Buffer; sha256: string; texts: Record<string, unknown> | null } {
	const limit = BUDGET.locale;
	const content = readContent(join(dir, name), name, limit.bytes);
	const found = { content, sha256: sha256Of(content) };

	let words: unknown;
	try {
		words = JSON.parse(content.toString('utf8'));
	} catch {
		throw new Error(`${name} is not JSON`);
	}

	if (!isObject(words)) throw new Error(`${name} must be a JSON object`);
	const problem = inputProblem(words, limit.value) ?? wordsProblem(words);
	if (problem != null) throw new Error(`${name}: ${problem}`);

	const texts = words._manifest;
	if (texts === undefined) return { ...found, texts: null };
	if (!isObject(texts)) throw new Error(`${name}: _manifest must be an object`);

	const tooMuch = inputProblem(texts, limit.manifestTexts);
	if (tooMuch != null) throw new Error(`${name}: _manifest: ${tooMuch}`);

	return { ...found, texts };
}

/** Reads what is in a plugin's directory besides the manifest and the component. Throws why it cannot be loaded */
export function readPluginFiles(dir: string): PluginFiles {
	const held = { client: new Map<string, Buffer>(), locales: new Map<string, Buffer>() };
	const client = clientFiles(dir, held.client);

	const names = fs.readdirSync(dir).filter(name => LOCALE_FILE.test(name)).sort();
	if (names.length > BUDGET.locale.files) throw new Error(`more than ${BUDGET.locale.files} locale files`);

	const sha256 = Object.fromEntries(client.map(file => [file.name, file.sha256]));
	const texts: Record<string, Record<string, unknown>> = {};

	for (const name of names) {
		const language = LANGUAGE.exec(name)?.[1];
		if (language == null) throw new Error(`${quoted(name)} is not locale.<language>.json`);

		const locale = localeOf(dir, name);
		sha256[name] = locale.sha256;
		if (locale.texts != null) texts[language] = locale.texts;

		// Words of another language could never be asked for
		if (CORE_LANGUAGES.has(language)) held.locales.set(language, locale.content);
	}

	return { client, texts, sha256, held };
}

/** What each manifest that was loaded came with: approving a manifest approves these bytes too */
const broughtWith = new WeakMap<PluginManifest, { files: PluginFiles; componentSha256: string | null }>();

export function keepBrought(manifest: PluginManifest, files: PluginFiles, componentSha256: string | null): void {
	broughtWith.set(manifest, { files, componentSha256 });
}

export function pluginFiles(manifest: PluginManifest): PluginFiles {
	const files = broughtWith.get(manifest)?.files;
	if (files == null) throw new Error(`plugin "${manifest.id}" was not loaded from disk`);
	return files;
}

export function componentHash(manifest: PluginManifest): string {
	const hash = broughtWith.get(manifest)?.componentSha256;
	if (hash == null) throw new Error(`plugin "${manifest.id}" was not loaded from disk`);
	return hash;
}
