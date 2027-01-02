/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { extname } from 'node:path';
import { Injectable } from '@nestjs/common';
import { bindThis } from '@/decorators.js';
import { HoniPlugService } from '@/core/honiplug/HoniPlugService.js';
import type { FastifyInstance, FastifyPluginOptions } from 'fastify';

const TYPES: Record<string, string> = {
	'.js': 'text/javascript; charset=utf-8',
	'.json': 'application/json; charset=utf-8',
	'.svg': 'image/svg+xml',
	'.png': 'image/png',
	'.webp': 'image/webp',
	'.woff2': 'font/woff2',
	'.wasm': 'application/wasm',
};

@Injectable()
export class HoniPlugAssetServerService {
	constructor(
		private honiPlugService: HoniPlugService,
	) {
	}

	/** Sends `client/` and the locale files, exactly as approved: the digest is of what was read at the start */
	@bindThis
	public createServer(fastify: FastifyInstance, options: FastifyPluginOptions, done: (err?: Error) => void) {
		fastify.get<{ Params: { id: string; digest: string; '*': string } }>('/:id/:digest/*', async (request, reply) => {
			const { id, digest, '*': name } = request.params;
			reply.header('X-Content-Type-Options', 'nosniff');

			const plugin = this.honiPlugService.plugins.get(id);
			const content = /^(client\/|locale\.)/.test(name) ? plugin?.files.get(name) : undefined;
			const type = TYPES[extname(name)];

			// A service worker would stay in the browser after a revocation
			const isServable = plugin?.digest === digest && content != null && type != null && request.headers['service-worker'] == null;
			const status = isServable ? await this.honiPlugService.getStatus(plugin) : null;
			if (!status?.approved || !status.enabled) return reply.code(404).header('Cache-Control', 'no-store').send();

			// An SVG that is opened by itself would run its scripts on this origin
			if (type !== TYPES['.js']) reply.header('Content-Security-Policy', 'default-src \'none\'; sandbox');

			return reply
				.header('Cache-Control', 'private, max-age=31536000, immutable')
				.type(type)
				.send(content);
		});

		done();
	}
}
