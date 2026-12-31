/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Names of what plugins add, as they are stored and sent. Nothing else takes them apart

const PLUGIN_ITEM = /^honiplug:([a-z0-9-]+):(.+)$/;
const DECLARED = /^([a-z][a-z0-9-]*):(\w+)$/;
const PERMISSION = /^(read|write|write:admin):honiplug:([a-z0-9-]+)$/;

const parse = (pattern: RegExp, name: string) => {
	const found = pattern.exec(name);
	return found == null ? null : { id: found[1], name: found[2] };
};

/** A widget or an item of the navigation bar, as it is in the settings of a user */
export const itemName = (id: string, name: string) => `honiplug:${id}:${name}`;
export const parseItemName = (name: string) => parse(PLUGIN_ITEM, name);

/** A policy, an achievement or a type of moderation log */
export const declaredName = (id: string, name: string) => `${id}:${name}`;
export const parseDeclaredName = (name: string) => parse(DECLARED, name);

export function parsePermission(permission: string) {
	const found = PERMISSION.exec(permission);
	return found == null ? null : { access: found[1] as 'read' | 'write' | 'write:admin', id: found[2] };
}
