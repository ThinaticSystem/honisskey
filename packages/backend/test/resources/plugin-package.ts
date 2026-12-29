/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Test plugins made from the sample `plugin-package/screen-only`, and the shapes of a package the host refuses

import * as fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const SAMPLE = fileURLToPath(new URL('./plugin-package/screen-only', import.meta.url));
export const KIB = 1024;
export const MIB = 1024 * 1024;

type Manifest = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type Change = (dir: string, manifest: Manifest, outside: string) => void;

export const write = (dir: string, name: string, content: string | Buffer): void => {
	fs.mkdirSync(join(dir, name, '..'), { recursive: true });
	fs.writeFileSync(join(dir, name), content);
};

/** A JSON object of exactly `bytes` bytes */
export const jsonOfBytes = (bytes: number): string => JSON.stringify({ pad: 'x'.repeat(bytes - JSON.stringify({ pad: '' }).length) });

/** Copies the sample into `root` as the plugin `id` and lets `change` alter the copy. `outside` is for link targets */
export function install(root: string, id: string, change?: Change, outside = `${root}.outside`): string {
	const dir = join(root, id);
	fs.cpSync(SAMPLE, dir, { recursive: true });
	const manifest = JSON.parse(fs.readFileSync(join(dir, 'manifest.json'), 'utf8')) as Manifest;
	manifest.id = id;
	const own = join(outside, id);
	fs.mkdirSync(own, { recursive: true });
	change?.(dir, manifest, own);
	fs.writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, '\t'));
	return dir;
}

/** Makes a plugin one with a component. Loading only hashes it: these bytes are not a component */
export const withComponent: Change = (dir, manifest) => {
	manifest.component = 'plugin.component.wasm';
	write(dir, 'plugin.component.wasm', 'not run by these tests');
};

const nested = (depth: number): unknown => depth === 1 ? { end: 'x' } : { in: nested(depth - 1) };
const numbered = (count: number, name: (i: number) => string): string[] => Array.from({ length: count }, (_, i) => name(i));

/** `[shape, how to make it from the sample, what the list says]` */
export const BROKEN: [string, Change, RegExp][] = [
	['link-file', (dir, _, outside) => {
		write(outside, 'x.js', 'x');
		fs.symlinkSync(join(outside, 'x.js'), join(dir, 'client/x.js'));
	}, /client\/x\.js is a symbolic link/],
	['link-directory', (dir, _, outside) => {
		write(outside, 'sub/x.js', 'x');
		fs.symlinkSync(join(outside, 'sub'), join(dir, 'client/sub'));
	}, /client\/sub is a symbolic link/],
	['link-on-the-way', (dir, _, outside) => {
		write(outside, 'b/x.js', 'x');
		fs.mkdirSync(join(dir, 'client/a'));
		fs.symlinkSync(join(outside, 'b'), join(dir, 'client/a/b'));
	}, /client\/a\/b is a symbolic link/],
	['link-client', (dir, _, outside) => {
		fs.renameSync(join(dir, 'client'), join(outside, 'client'));
		fs.symlinkSync(join(outside, 'client'), join(dir, 'client'));
	}, /client must be a directory, not a link/],
	['link-locale', (dir, _, outside) => {
		write(outside, 'words.json', '{}');
		fs.symlinkSync(join(outside, 'words.json'), join(dir, 'locale.fr-FR.json'));
	}, /locale\.fr-FR\.json is a symbolic link/],
	['unreadable', dir => fs.chmodSync(join(dir, 'client/index.js'), 0), /EACCES.*client\/index\.js/],
	['big-file', dir => write(dir, 'client/big.js', Buffer.alloc(8 * MIB + 1)), /client\/big\.js is larger than 8388608 bytes/],
	['big-total', dir => {
		write(dir, 'client/a.js', Buffer.alloc(8 * MIB));
		write(dir, 'client/b.js', Buffer.alloc(8 * MIB));
	}, /larger than 16777216 bytes together/],
	['many-files', dir => numbered(256, i => `client/f${i}.js`).forEach(name => write(dir, name, '')), /more than 256 files/],
	['many-directories', dir => numbered(65, i => `client/d${i}`).forEach(name => fs.mkdirSync(join(dir, name))), /more than 64 directories/],
	['long-path', dir => write(dir, `client/${'d'.repeat(100)}/${'f'.repeat(90)}.js`, ''), /at most 200 characters/],
	['unknown-extension', dir => write(dir, 'client/index.ts', ''), /client\/index\.ts: only .* files are loaded/],
	['html', dir => write(dir, 'client/page.html', ''), /client\/page\.html: only .* files are loaded/],
	['bad-file-name', dir => write(dir, 'client/a b.js', ''), /a name may only have/],
	['bad-directory-name', dir => fs.mkdirSync(join(dir, 'client/é')), /a name may only have/],
	['fifo', dir => { execFileSync('mkfifo', [join(dir, 'client/pipe.js')]); }, /client\/pipe\.js is not a regular file/],
	['no-entry', (_, manifest) => { manifest.client.entry = 'client/main.js'; }, /client\.entry "client\/main\.js" is not a \.js file under client\//],
	['entry-not-a-module', (dir, manifest) => {
		write(dir, 'client/data.json', '{}');
		manifest.client.entry = 'client/data.json';
	}, /client\.entry "client\/data\.json" is not a \.js file/],
	['undeclared-client', (dir, manifest, outside) => {
		withComponent(dir, manifest, outside);
		delete manifest.client;
	}, /client directory but the manifest has no "client"/],
	['neither', (dir, manifest) => {
		fs.renameSync(join(dir, 'client'), join(dir, 'source'));
		delete manifest.client;
	}, /needs a "component", a "client" or both/],
	['endpoints-without-component', (_, manifest) => { manifest.endpoints = { [`${manifest.id}/run`]: { params: { type: 'object' } } }; }, /"endpoints" needs a "component"/],
	['channels-without-component', (_, manifest) => { manifest.channels = {}; }, /"channels" needs a "component"/],
	['user-events-without-component', (_, manifest) => { manifest.userEvents = {}; }, /"userEvents" needs a "component"/],
	['timers-without-component', (_, manifest) => { manifest.timers = {}; }, /"timers" needs a "component"/],
	['subscribes-without-component', (_, manifest) => { manifest.subscribes = []; }, /"subscribes" needs a "component"/],
	['upstreams-without-component', (_, manifest) => { manifest.upstreams = []; }, /"upstreams" needs a "component"/],
	['config-without-component', (_, manifest) => { manifest.config = { type: 'object' }; }, /"config" needs a "component"/],
	['requires-without-component', (_, manifest) => { manifest.requires = []; }, /"requires" needs a "component"/],
	['log-types-without-component', (_, manifest) => { manifest.moderationLogTypes = []; }, /"moderationLogTypes" needs a "component"/],
	['broken-locale', dir => write(dir, 'locale.en-US.json', '{'), /locale\.en-US\.json is not JSON/],
	['leaf-not-a-string', dir => write(dir, 'locale.en-US.json', '{"a":{"b":1}}'), /locale\.en-US\.json: the value of "b" is not a string/],
	['deep-locale', dir => write(dir, 'locale.en-US.json', JSON.stringify(nested(9))), /locale\.en-US\.json: nested deeper than 8/],
	['big-locale', dir => write(dir, 'locale.en-US.json', jsonOfBytes(256 * KIB + 1)), /locale\.en-US\.json is larger than 262144 bytes/],
	['many-words', dir => write(dir, 'locale.en-US.json', JSON.stringify(Object.fromEntries(numbered(4096, i => `k${i}`).map(key => [key, 'x'])))), /locale\.en-US\.json: more than 4096 values/],
	['big-manifest-texts', dir => write(dir, 'locale.en-US.json', JSON.stringify({ _manifest: { title: 'x'.repeat(32 * KIB) } })), /_manifest: more than 32768 characters/],
	['forbidden-key', dir => write(dir, 'locale.en-US.json', '{"__proto__":"x"}'), /the key "__proto__" is not allowed/],
	['bad-locale-name', dir => write(dir, 'locale.ja_JP.json', '{}'), /"locale\.ja_JP\.json" is not locale\.<language>\.json/],
	['many-locales', dir => numbered(63, i => `locale.aa-${String(i).padStart(2, '0')}.json`).forEach(name => write(dir, name, '{}')), /more than 64 locale files/],
	['description-twice', (_, manifest) => { manifest.description = 'also here'; }, /description is in both manifest\.json and locale\./],
	['unknown-use', (_, manifest) => { manifest.client.uses = ['camera']; }, /\/client\/uses\/0 must be equal to one of the allowed values/],
	['unknown-client-field', (_, manifest) => { manifest.client.extra = true; }, /\/client must NOT have additional properties/],
	['unknown-client-version', (_, manifest) => { manifest.client.apiVersion = 2; }, /\/client\/apiVersion must be equal to constant/],
];
