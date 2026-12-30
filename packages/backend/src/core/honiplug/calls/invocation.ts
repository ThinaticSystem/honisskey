/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { MiLocalUser } from '@/models/User.js';
import type { CoreEventName } from '../core-events.js';
import type { PluginManifest } from '../manifest/manifest.js';
import type { PluginStatus } from '../HoniPlugStateService.js';
import type { LoadedPlugin } from '../runtime/runner.js';

/** One run of a component: for whom, and about whom */
export type Invocation = {
	manifest: PluginManifest;
	status: PluginStatus;
	caller: MiLocalUser | null;
	/** User ids the request itself names (validated `misskey:id` params, or the users of a core event) */
	subjects: ReadonlySet<string>;
	/** Set while a core event is handled: a message can then be addressed only to a user the event names */
	event: CoreEventName | null;
	/** True only inside an endpoint that requires a moderator */
	asModerator: boolean;
};

/** A plugin as this server runs it */
export type Plugin = LoadedPlugin<Invocation>;
