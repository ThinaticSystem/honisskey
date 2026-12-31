/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Everything that the screen of a plugin can import from 'honiplug-kit'. build.ts reads the names from here.
// No component and nothing of Vue: a plugin says with MSIE what there is, and the kit draws it

export { definePlugin } from './plugin.js';
export type { Host, Notice, Part, Screen, UserPart } from './plugin.js';

export { perHost, useHost } from './use-host.js';
export type { Icon } from './surface/vocabulary.js';

export { announce } from './surface/announce.js';
export { avatarMark, folder, icon, immediate } from './surface/vocabulary.js';
