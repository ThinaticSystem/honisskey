/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Small functions that read or write a JSON value

export const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** What is at `path`, keys joined by dots, or undefined */
export const valueAt = (object: unknown, path: string): unknown =>
	path.split('.').reduce<unknown>((value, key) => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined, object);

/** JSON with sorted keys, so that the order of keys does not matter */
export const canonicalJson = (value: unknown): string => JSON.stringify(value, (_, item) =>
	isObject(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a < b ? -1 : 1)) : item);
