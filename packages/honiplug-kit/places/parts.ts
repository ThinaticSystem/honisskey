/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Part } from '../plugin.js';

export const nameOf = (part: Part): string => typeof part === 'string' ? part : part.state;
