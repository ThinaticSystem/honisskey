/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { createHash } from 'node:crypto';
import { canonicalJson } from './json.js';

export const sha256Of = (content: string | Uint8Array): string => createHash('sha256').update(content).digest('hex');

/** Of a JSON value: the same for the same value, whatever the order of its keys */
export const digestOf = (value: unknown): string => sha256Of(canonicalJson(value));
