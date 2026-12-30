/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What a manifest may declare: each table is of changes to the sample that make the host refuse it, with the reason

import * as assert from 'node:assert';
import * as fs from 'node:fs';
import { describe, test } from 'vitest';
import { install, write, type Change } from '../../resources/honiplug/package.js';
import { pluginDirectories } from '../../resources/honiplug/host.js';

const directories = pluginDirectories();

/** Why the sample is refused after `change`, or null */
function problemAfter(change: Change): string | null {
	const root = directories.make();
	install(root, 'p', change);
	return directories.load(root).p.error;
}

type Refused = [what: string, change: Change, reason: RegExp];

const UNSTORABLE = /^invalid manifest: a key or a text holds NUL or half of a surrogate pair$/;

const TEXTS: Refused[] = [
	['nul-version', (_, m) => { m.version = '1\u0000'; }, UNSTORABLE],
	['nul-description', (_, m) => { m.description = 'a\u0000b'; }, UNSTORABLE],
	['high-half', (_, m) => { m.userSettings = { type: 'object', properties: { a: { type: 'string', default: '\ud83d' } } }; }, UNSTORABLE],
	['low-half', (_, m) => { m.userSettings = { type: 'object', properties: { a: { type: 'string', enum: ['\udd00'] } } }; }, UNSTORABLE],
	['half-in-a-name', (_, m) => { m.userSettings = { type: 'object', properties: { ['a\ud800']: { type: 'string' } } }; }, UNSTORABLE],
	['nul-in-a-name', (_, m) => { m.userSettings = { type: 'object', properties: { ['a\u0000']: { type: 'string' } } }; }, UNSTORABLE],
];

/** When the client loads the code, and whom it shows a part of the screen to */
const SCREEN: Refused[] = [
	['load-unknown', (_, m) => { m.client.load = { signedIn: 'later' }; }, /client\.load\.signedIn: "later" is not one of start, shown, opened/],
	['load-never', (_, m) => { m.client.load = { signedIn: 'never' }; }, /client\.load\.signedIn: "never" is not one of start, shown, opened/],
	['load-visitor', (_, m) => { m.client.load = { signedOut: 'soon' }; }, /client\.load\.signedOut: "soon" is not one of start, shown, opened, never/],
	['load-field', (_, m) => { m.client.load = { guest: 'start' }; }, /\/client\/load must NOT have additional properties/],
	['load-long', (_, m) => { m.client.load = { signedOut: 'x'.repeat(17) }; }, /\/client\/load\/signedOut must NOT have more than 16 characters/],
	['policy-undeclared', (_, m) => { m.client.pages[0].navigation = { policies: ['canSee'] }; }, /client\.pages: policies: "canSee" is not a boolean policy that the manifest declares/],
	['policy-number', (_, m) => {
		m.policies = { many: { type: 'integer', default: 1, aggregate: 'max' } };
		m.client.pages[0].navigation = { policies: ['many'] };
	}, /client\.pages: policies: "many" is not a boolean policy/],
	['policy-widget', (_, m) => { m.client.widgets = [{ name: 'w', policies: ['nope'] }]; }, /client\.widgets: policies: "nope" is not a boolean policy/],
	['policy-none', (_, m) => { m.client.pages[0].navigation = { policies: [] }; }, /\/navigation\/policies must NOT have fewer than 1 items/],
	['policy-many', (_, m) => { m.client.pages[0].navigation = { policies: Array.from({ length: 9 }, (_, i) => `p${i}`) }; }, /\/navigation\/policies must NOT have more than 8 items/],
	['before-long', (_, m) => { m.client.pages[0].navigation = { before: 'a'.repeat(65) }; }, /\/navigation\/before must NOT have more than 64 characters/],
	['before-shape', (_, m) => { m.client.pages[0].navigation = { before: 'a b' }; }, /\/navigation\/before must match pattern/],
	['navigation-field', (_, m) => { m.client.pages[0].navigation = { after: 'games' }; }, /\/navigation must NOT have additional properties/],
	['widget-page', (_, m) => { m.client.widgets = [{ name: 'w', page: '/elsewhere' }]; }, /client\.widgets: "w": page "\/elsewhere" is not the path of one of client\.pages/],
	['button-policy', (_, m) => { m.client.timelineButton = { policies: ['nope'] }; }, /client\.timelineButton: policies: "nope" is not a boolean policy/],
	['button-field', (_, m) => { m.client.timelineButton = { icon: 'x' }; }, /\/client\/timelineButton must NOT have additional properties/],
];

const PATHS: Refused[] = [
	['another site', (_, m) => { m.client.pages = [{ path: '//example.com/x' }]; }, /starts with "\/\/"/],
	['another site written with a backslash', (_, m) => { m.client.pages = [{ path: '/\\example.com/x' }]; }, /has a backslash/],
	['a backslash further on', (_, m) => { m.client.pages = [{ path: '/a' }, { path: '/b\\c' }]; }, /has a backslash/],
	['a control character', (_, m) => { m.client.pages = [{ path: '/a\u0001' }]; }, /has a control character/],
	['a line break', (_, m) => { m.client.pages = [{ path: '/a\nb' }]; }, /has a control character/],
	['a delete character', (_, m) => { m.client.pages = [{ path: '/a\u007f' }]; }, /has a control character/],
	['a C1 control character', (_, m) => { m.client.pages = [{ path: '/a\u0085' }]; }, /has a control character/],
	['the same path twice', (_, m) => { m.client.pages = [{ path: '/a' }, { path: '/b' }, { path: '/a', replace: true }]; }, /"\/a" is listed twice/],
	['a slash at the end', (_, m) => { m.client.pages = [{ path: '/a/' }]; }, /"\/a\/" ends with "\/"/],
	['two slashes inside', (_, m) => { m.client.pages = [{ path: '/a//b' }]; }, /"\/a\/\/b" has "\/\/"/],
];

const emoji = (name: string, changes: Record<string, unknown> = {}) => ({ name, image: '/fluent-emoji/1f399.png', frame: 'bronze', ...changes });

const declaring = (achievements: unknown): Change => (dir, manifest) => {
	manifest.achievements = achievements;
	write(dir, 'client/medal.png', 'not read by the server');
};

const ACHIEVEMENTS: Refused[] = [
	['achievement-twice', declaring([emoji('a'), emoji('a')]), /achievements: "a" is declared twice/],
	['achievement-field', declaring([emoji('a', { title: 'x' })]), /\/achievements\/0 must NOT have additional properties/],
	['bad-name', declaring([emoji('a:b')]), /\/achievements\/0\/name must match pattern/],
	['bad-color', declaring([emoji('a', { background: ['red', '#000000'] })]), /\/achievements\/0\/background\/0 must match pattern/],
	['one-color', declaring([emoji('a', { background: ['#000000'] })]), /\/achievements\/0\/background must NOT have fewer than 2 items/],
	['bad-frame', declaring([emoji('a', { frame: 'wood' })]), /\/achievements\/0\/frame must be equal to one of the allowed values/],
	['no-frame', declaring([{ name: 'a', image: '/fluent-emoji/1f399.png' }]), /\/achievements\/0 must have required property 'frame'/],
	['no-emoji', declaring([emoji('a', { image: '/fluent-emoji/0.png' })]), /achievements: "a": there is no image "\/fluent-emoji\/0\.png"/],
	['no-file', declaring([emoji('a', { image: 'client/none.png' })]), /achievements: "a": there is no image "client\/none\.png"/],
	['not-image', declaring([emoji('a', { image: 'client/index.js' })]), /achievements: "a": there is no image "client\/index\.js"/],
	['elsewhere', declaring([emoji('a', { image: '/fluent-emoji/../x.png' })]), /achievements: "a": there is no image/],
	['too-many', declaring(Array.from({ length: 65 }, (_, i) => emoji(`a${i}`))), /\/achievements must NOT have more than 64 items/],
	['achievements-without-screen', (dir, manifest) => {
		manifest.achievements = [emoji('a')];
		manifest.component = 'plugin.component.wasm';
		write(dir, 'plugin.component.wasm', 'not run by these tests');
		delete manifest.client;
		fs.rmSync(`${dir}/client`, { recursive: true });
	}, /"achievements" need a "client"/],
];

describe('plugin manifest: what is refused, with the reason', () => {
	test.each([...TEXTS, ...SCREEN, ...PATHS, ...ACHIEVEMENTS])('%s', (_, change, reason) => {
		assert.match(problemAfter(change) ?? 'loaded', reason);
	});
});

describe('plugin manifest: what is close to it and loads', () => {
	test.each<[string, Change]>([
		['a whole surrogate pair', (_, m) => { m.version = 'a \ud83d\udd0a'; }],
		['a path of a slash alone, and one between two parts', (_, m) => { m.client.pages = [{ path: '/' }, { path: '/a' }, { path: '/a/b' }]; }],
		['two paths that differ in case', (_, m) => { m.client.pages = [{ path: '/a' }, { path: '/A' }]; }],
	])('%s', (_, change) => {
		assert.strictEqual(problemAfter(change), null);
	});
});
