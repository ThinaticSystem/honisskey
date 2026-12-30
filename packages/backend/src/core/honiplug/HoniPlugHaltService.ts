/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A plugin that is not run because it kept failing: halts it in this process and for every other one, and tells the
// administrators. The notification is written in the reader's language from the locale files of core.
//
// The words come first, then the service. What the database keeps of a halt is in HoniPlugStateService.ts.

import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { Inject, Injectable } from '@nestjs/common';
import * as Redis from 'ioredis';
import { load as loadYaml } from 'js-yaml';
import { languages } from 'i18n/const';
import { DI } from '@/di-symbols.js';
import type { MiMeta } from '@/models/Meta.js';
import type { Config } from '@/config.js';
import { bindThis } from '@/decorators.js';
import { CacheService } from '@/core/CacheService.js';
import { GlobalEventService } from '@/core/GlobalEventService.js';
import { NotificationService } from '@/core/NotificationService.js';
import { RoleService } from '@/core/RoleService.js';
import { pluginKey } from './calls/data.js';
import type { PluginManifest } from './manifest/manifest.js';
import { BUDGET } from './misc/budget.js';
import { messageOf } from './misc/error.js';
import { oneLine, HoniPlugLoggerService } from './HoniPlugLoggerService.js';
import { HoniPlugStateService } from './HoniPlugStateService.js';

/** One line that the database can store, cut at a length; a plugin chooses a part of `text` */
export const haltReason = (text: string): string => oneLine(text, BUDGET.halt.reasonChars - 1).replace(/\p{Surrogate}/gu, '\uFFFD');

type Words = { _notification?: { pluginHaltedHeader?: string; pluginHaltedBody?: string } };

/** The words of one locale file of core; none when there is no such file */
async function wordsOf(rootDir: string, language: string): Promise<NonNullable<Words['_notification']>> {
	try {
		return (loadYaml(await readFile(join(rootDir, 'locales', `${language}.yml`), 'utf8')) as Words | null)?._notification ?? {};
	} catch {
		return {};
	}
}

/**
 * The notification of a halt in `lang`, or in ja-JP where that has no words for it. The body is shown as MFM:
 * what the plugin had a part in is set where nothing of it is read as markup, a mention or a link
 */
export async function haltNotice(
	rootDir: string,
	lang: string | null,
	plugin: string,
	reason: string,
): Promise<{ header: string; body: string }> {
	// The language is of a user's choosing and becomes a file name
	const language = (languages as readonly string[]).includes(lang ?? '') ? lang! : 'ja-JP';
	const [own, base] = await Promise.all([wordsOf(rootDir, language), wordsOf(rootDir, 'ja-JP')]);
	const shown = oneLine(reason, BUDGET.halt.noticeChars).replace(/\p{Surrogate}/gu, '\uFFFD').replace(/<\/?plain>/gi, ' ');

	return {
		header: own.pluginHaltedHeader || base.pluginHaltedHeader || 'A plugin was stopped',
		body: (own.pluginHaltedBody || base.pluginHaltedBody || '{name}: {reason}')
			.replace(/\{(name|reason)\}/g, (_, key) => key === 'name' ? plugin : `<plain>${shown}</plain>`),
	};
}

@Injectable()
export class HoniPlugHaltService {
	/** The plugins that this process has halted and that it has not yet seen being tried again */
	public readonly haltedHere = new Set<string>();

	constructor(
		@Inject(DI.config)
		private config: Config,

		@Inject(DI.redis)
		private redisClient: Redis.Redis,

		@Inject(DI.meta)
		private meta: MiMeta,

		private cacheService: CacheService,
		private globalEventService: GlobalEventService,
		private notificationService: NotificationService,
		private roleService: RoleService,
		private honiPlugLoggerService: HoniPlugLoggerService,
		private honiPlugStateService: HoniPlugStateService,
	) {
	}

	/** Halts a plugin that keeps failing: at once here, for every process as soon as it can be stored */
	@bindThis
	public async halt(manifest: PluginManifest, reason: string): Promise<void> {
		this.honiPlugStateService.holdHalt(manifest, haltReason(reason));
		this.haltedHere.add(manifest.id);
		await this.store(manifest.id, haltReason(reason));
	}

	/** Whether a halt of this process is no longer there. One that still waits is stored now */
	@bindThis
	public async isGone(manifest: PluginManifest): Promise<boolean> {
		const { id } = manifest;
		try {
			const { halted } = await this.honiPlugStateService.status(manifest);
			if (halted == null) return true;
			if (this.honiPlugStateService.haltWaits(id)) await this.store(id, halted.reason);
		} catch (err) {
			this.honiPlugLoggerService.write(id, 'warn', `Plugin "${id}": its halt could not be looked at: ${messageOf(err)}`);
		}

		return false;
	}

	/** The plugin is tried again */
	@bindThis
	public forget(pluginId: string): void {
		this.haltedHere.delete(pluginId);
		this.honiPlugStateService.dropHeldHalt(pluginId);
	}

	/** The one process that stores it tells the others, and the administrators */
	private async store(pluginId: string, reason: string): Promise<void> {
		try {
			if (!await this.honiPlugStateService.storeHalt(pluginId)) return;
		} catch (err) {
			this.honiPlugLoggerService.write(pluginId, 'warn', `Plugin "${pluginId}": its halt could not be stored yet: ${messageOf(err)}`);
			return;
		}

		this.honiPlugLoggerService.logger.error(`Plugin "${pluginId}" is halted: ${reason}`);
		this.globalEventService.publishInternalEvent('honiPlugHalted', { name: pluginId });

		try {
			await this.tellAdministrators(pluginId, reason);
		} catch (err) {
			this.honiPlugLoggerService.logger.warn(`The administrators could not be told that plugin "${pluginId}" is halted: ${messageOf(err)}`);
		}
	}

	private async tellAdministrators(pluginId: string, reason: string): Promise<void> {
		// Once in a while for one plugin, however often and by whichever process it is halted
		if (await this.redisClient.set(pluginKey(pluginId, 'halt-notified'), '1', 'PX', BUDGET.halt.noticeEveryMs, 'NX') == null) return;

		const administrators = new Set(await this.roleService.getAdministratorIds());
		if (this.meta.rootUserId != null) administrators.add(this.meta.rootUserId);

		for (const userId of administrators) {
			const { lang } = await this.cacheService.userProfileCache.fetch(userId);
			const { header, body } = await haltNotice(this.config.rootDir, lang, pluginId, reason);
			this.notificationService.createNotification(userId, 'app', {
				appAccessTokenId: null,
				customHeader: header,
				customBody: body,
				customIcon: null,
			});
		}
	}
}
