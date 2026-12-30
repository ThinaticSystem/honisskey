/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A server of what browsers get of plugins. The HTTP server and the state service are the real ones; only the stored rows
// are kept here instead of in a database

import * as assert from 'node:assert';
import { request, type IncomingHttpHeaders } from 'node:http';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterAll } from 'vitest';
import { pluginClientsMeta } from '@/core/honiplug/client-meta.js';
import { approvalSubject } from '@/core/honiplug/manifest/approval.js';
import { PLUGIN_ASSETS_PREFIX, HoniPlugAssetServerService } from '@/server/HoniPlugAssetServerService.js';
import { statesOver, type pluginDirectories } from './host.js';

type Row = { enabled: boolean; approvedDigest: string | null; approvedDeclaration: unknown; config: Record<string, unknown>; revocations: number };

/** Makes such servers over directories of `directories`. They are closed after the tests of the file that calls this */
export function assetServers(directories: ReturnType<typeof pluginDirectories>) {
	const apps: FastifyInstance[] = [];

	afterAll(async () => {
		for (const app of apps) await app.close();
	});

	/** A server over the plugins of `root`, with the real state service on rows kept here */
	return async function host(root: string, options: { closed?: boolean } = {}) {
		const plugins = directories.load(root, { clientCode: options.closed ? undefined : '1' });
		const rows = new Map<string, Row>();
		const database = { broken: false };

		const states = statesOver(name => {
			if (database.broken) throw new Error('the database says no');
			return rows.get(name);
		});

		const logger = { getLogger: () => ({ error: () => {} }) };
		const app = Fastify();
		apps.push(app);
		app.register(new HoniPlugAssetServerService(states, logger as never).createServer, { prefix: PLUGIN_ASSETS_PREFIX });

		await app.listen({ port: 0, host: '127.0.0.1' });
		const port = (app.server.address() as { port: number }).port;

		const manifestOf = (id: string) => {
			const manifest = plugins[id].manifest;
			assert.ok(manifest, plugins[id].error ?? id);
			return manifest;
		};

		const digestOf = (id: string) => approvalSubject(manifestOf(id)).digest;
		const set = (id: string, row: Partial<Row> = {}) => rows.set(id, {
			enabled: true,
			approvedDigest: digestOf(id),
			approvedDeclaration: approvalSubject(manifestOf(id)).declaration,
			config: {},
			revocations: 0,
			...row,
		});

		/** The path goes out exactly as written here */
		const raw = (path: string, method = 'GET', headers: Record<string, string> = {}) => new Promise<{ status: number; headers: IncomingHttpHeaders; body: Buffer }>((resolve, reject) => {
			const req = request({ host: '127.0.0.1', port, method, path, headers, agent: false }, res => {
				const pieces: Buffer[] = [];
				res.on('data', piece => pieces.push(piece)).on('end', () => resolve({ status: res.statusCode!, headers: res.headers, body: Buffer.concat(pieces) }));
			});
			req.on('error', reject);
			req.end();
		});

		const url = (id: string, name: string, digest = digestOf(id)) => `${PLUGIN_ASSETS_PREFIX}/${id}/${digest}/${name}`;
		const get = (id: string, name: string, digest?: string) => raw(url(id, name, digest));
		const status = async (id: string, name: string) => (await get(id, name)).status;
		const boot = async () => (await pluginClientsMeta(states)).pluginClients;

		return { plugins, rows, database, states, manifestOf, digestOf, set, raw, url, get, status, boot };
	};
}
