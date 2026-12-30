/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What the unit tests of HoniPlug share: directories of plugins, and the host with stand-ins for the rest of the server

import * as fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, vi } from 'vitest';
import type { PluginTimers } from '@/core/honiplug/background/timers.js';
import { HoniPlugHostCallService } from '@/core/honiplug/calls/HoniPlugHostCallService.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import { HoniPlugHaltService } from '@/core/honiplug/HoniPlugHaltService.js';
import { HoniPlugLoggerService } from '@/core/honiplug/HoniPlugLoggerService.js';
import { HoniPlugStateService } from '@/core/honiplug/HoniPlugStateService.js';
import type { InstalledPlugin } from '@/core/honiplug/manifest/load.js';
import { reloadInstalledPlugins } from '@/core/honiplug/registry.js';
import type { PluginRunner } from '@/core/honiplug/runtime/runner.js';
import { HoniPlugEndpointService } from '@/server/api/HoniPlugEndpointService.js';

/** Directories that are gone, with the variables set here, after the tests of the file that calls this */
export function pluginDirectories() {
	const made: string[] = [];

	afterAll(() => {
		vi.unstubAllEnvs();
		for (const base of made) fs.rmSync(base, { recursive: true, force: true });
	});

	return {
		/** A new empty directory for plugins, alone in a directory of its own */
		make(): string {
			const base = fs.mkdtempSync(join(tmpdir(), 'plugin-test-'));
			made.push(base);
			const root = join(base, 'plugins');
			fs.mkdirSync(root);
			return root;
		},
		/** Makes `root` the directory of the server and reads its plugins. `clientCode`: `HONIPLUG_ALLOW_CLIENT_CODE` */
		load(root: string, { clientCode }: { clientCode?: string } = {}): Record<string, InstalledPlugin> {
			vi.stubEnv('HONIPLUG_PLUGINS_DIR', root);
			vi.stubEnv('HONIPLUG_ALLOW_CLIENT_CODE', clientCode);
			return Object.fromEntries(reloadInstalledPlugins().map(plugin => [plugin.id, plugin]));
		},
	};
}

/** The real state service over rows that the test keeps instead of a database */
export function statesOver(findRow: (name: string) => unknown): HoniPlugStateService {
	const findOneBy = async ({ name }: { name: string }) => findRow(name) ?? null;
	const repository = {
		findOneBy,
		// The names with stored data: none but of what is installed
		query: async () => [],
		// Reads through the database that is written to, as the service asks
		manager: { connection: { createQueryRunner: () => ({ manager: { findOneBy: (_: unknown, where: { name: string }) => findOneBy(where) }, release: async () => {} }) } },
	};

	return new HoniPlugStateService({} as never, repository as never);
}

type Services =
	| 'config' | 'redisClient' | 'meta' | 'usersRepository' | 'blockingsRepository' | 'honiPlugStateService' | 'httpRequestService' | 'cacheService'
	| 'globalEventService' | 'userEntityService' | 'roleService' | 'moderationLogService' | 'loggerService' | 'redisForSub' | 'notificationService' | 'honiPlugUserSettingService';

/** The lines the host logs, and the service that gives it a logger for them */
export function recordingLogger() {
	const logged: string[] = [];
	const log = (message: string) => { logged.push(message); };
	const logger = { error: log, warn: log, info: log, write: ({ message }: { message: string }) => log(message) };
	return { logged, loggerService: { getLogger: () => logger } };
}

type Given = Partial<Record<Services, unknown>>;

/** What the test gives of a service around the host, or an empty object */
const service = (given: Given, name: Services) => (given[name] ?? {}) as never;

/** What writes the lines of the host */
const makeLogger = (given: Given) => new HoniPlugLoggerService((given.loggerService ?? recordingLogger().loggerService) as never);

/** The real host functions. `given` holds what the test needs of the services around them; the others are empty objects */
export const makeHostCalls = (given: Given, logger = makeLogger(given)): HoniPlugHostCallService => new HoniPlugHostCallService(
	service(given, 'config'),
	service(given, 'redisClient'),
	service(given, 'meta'),
	service(given, 'usersRepository'),
	service(given, 'cacheService'),
	service(given, 'globalEventService'),
	service(given, 'userEntityService'),
	service(given, 'roleService'),
	service(given, 'moderationLogService'),
	service(given, 'httpRequestService'),
	service(given, 'honiPlugStateService'),
	service(given, 'honiPlugUserSettingService'),
	logger,
);

/** The real host, with `given` as in `makeHostCalls` */
export function makeHost(given: Given): HoniPlugService {
	const logger = makeLogger(given);

	const halts = new HoniPlugHaltService(
		service(given, 'config'),
		service(given, 'redisClient'),
		service(given, 'meta'),
		service(given, 'cacheService'),
		service(given, 'globalEventService'),
		service(given, 'notificationService'),
		service(given, 'roleService'),
		logger,
		service(given, 'honiPlugStateService'),
	);

	return new HoniPlugService(
		service(given, 'redisClient'),
		service(given, 'redisForSub'),
		service(given, 'blockingsRepository'),
		service(given, 'globalEventService'),
		service(given, 'honiPlugStateService'),
		service(given, 'honiPlugUserSettingService'),
		halts,
		logger,
		makeHostCalls(given, logger),
	);
}

/** The endpoints that the plugins of a host declare, as the API server gets them */
export function endpointsOf(host: HoniPlugService): ReturnType<HoniPlugEndpointService['all']> {
	const parts = host as unknown as { honiPlugHostCallService: HoniPlugHostCallService; honiPlugLoggerService: HoniPlugLoggerService };
	return new HoniPlugEndpointService(host, parts.honiPlugHostCallService, parts.honiPlugLoggerService).all([]);
}

/** One round of a timer of a host, as its interval starts it */
export const runTimer = (host: HoniPlugService, pluginId: string, name: string): Promise<void> =>
	(host as unknown as { timers: PluginTimers }).timers.run(pluginId, name);

/** What runs the plugins of a host, by id: a test puts its own in place of the worker threads */
export const runtimesOf = (host: HoniPlugService): Map<string, { runtime: PluginRunner<unknown> | null }> =>
	(host as unknown as { plugins: Map<string, { runtime: PluginRunner<unknown> | null }> }).plugins;
