/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Installs what plugins are built and tested with: what this directory pins, and what each plugin pins in its own.
// usage: node plugin-sources/honiplug/install.ts

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const plugins = join(import.meta.dirname, 'plugins');

export const pluginDir = (name: string): string => join(plugins, name);

export const allPlugins = (): string[] => readdirSync(plugins).filter(name => existsSync(join(plugins, name, 'manifest.json')));

export function install(...dirs: string[]): void {
	for (const cwd of [import.meta.dirname, ...dirs]) {
		if (existsSync(join(cwd, 'package.json'))) execFileSync('pnpm', ['install', '--frozen-lockfile'], { cwd, stdio: 'inherit' });
	}
}

if (import.meta.main) install(...allPlugins().map(pluginDir));
