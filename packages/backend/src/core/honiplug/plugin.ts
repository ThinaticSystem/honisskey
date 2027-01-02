/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import { join, relative } from 'node:path';
import _Ajv from 'ajv';
import { packedHoniPlugManifestSchema } from '@/models/json-schema/honiplug.js';
import type { Packed } from '@/misc/json-schema.js';
import { compileConfig } from './config.js';

const Ajv = _Ajv.default;

const ajv = new Ajv({ strict: false });
const validateManifest = ajv.compile<Packed<'HoniPlugManifest'>>(packedHoniPlugManifestSchema);

export type HoniPlug = {
	id: string;
	manifest: Packed<'HoniPlugManifest'>;
	/** Of everything in `files`. An admin approves this, so nothing is read from the disk later */
	digest: string;
	files: Map<string, Buffer>;
	/** What each locale file says about the manifest, by language */
	texts: Record<string, Record<string, any>>;
	resolveConfig: ReturnType<typeof compileConfig>;
};

const sha256 = (data: string | Buffer) => crypto.createHash('sha256').update(data).digest('hex');

/** Reads a plugin from the directory that holds it. Throws when it cannot be used */
export function readPlugin(root: string, id: string): HoniPlug {
	const dir = fs.realpathSync(join(root, id));
	const manifest: unknown = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8'));

	if (!validateManifest(manifest)) {
		throw new Error(ajv.errorsText(validateManifest.errors, { dataVar: 'manifest' }));
	}

	if (manifest.id !== id) {
		throw new Error(`The directory of plugin "${manifest.id}" has another name`);
	}

	for (const [name, endpoint] of Object.entries(manifest.server?.endpoints ?? {})) {
		const forAdmin = name.startsWith(`admin/${id}/`) && (endpoint.requireModerator || endpoint.requireAdmin);
		if (!forAdmin && !name.startsWith(`${id}/`)) {
			throw new Error(`Endpoint "${name}" is not below "${id}/", or is below "admin/" without requiring a moderator`);
		}
		if (endpoint.unavailableError != null && !Object.hasOwn(endpoint.errors ?? {}, endpoint.unavailableError)) {
			throw new Error(`Endpoint "${name}" has no error "${endpoint.unavailableError}"`);
		}
	}

	for (const { path } of manifest.client?.pages ?? []) {
		if (path !== `/${id}` && !path.startsWith(`/${id}/`)) throw new Error(`Page "${path}" is not below "/${id}"`);
	}

	const names = fs.readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter(entry => entry.isFile())
		.map(entry => join(entry.parentPath, entry.name))
		// What a link leads to is not of the plugin, and would be sent to browsers
		.filter(path => fs.realpathSync(path) === path)
		.map(path => relative(dir, path))
		.filter(name => name === 'manifest.json' || name === manifest.server?.component || name.startsWith('client/') || /^locale\.[\w-]+\.json$/.test(name))
		.sort();

	for (const needed of [manifest.server?.component, manifest.client?.entry, manifest.icon?.type === 'image' ? manifest.icon.src : null]) {
		if (needed != null && !names.includes(needed)) throw new Error(`There is no file "${needed}"`);
	}

	const files = new Map(names.map(name => [name, fs.readFileSync(join(dir, name))]));

	return {
		id,
		manifest,
		digest: sha256(JSON.stringify([...files].map(([name, content]) => [name, sha256(content)]))),
		files,
		texts: Object.fromEntries(names.filter(name => name.startsWith('locale.')).map(name =>
			[name.split('.')[1], JSON.parse(files.get(name)!.toString())._manifest ?? {}])),
		resolveConfig: compileConfig(manifest),
	};
}
