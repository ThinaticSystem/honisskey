/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const honiPlugPermission = (kind: 'read' | 'write' | 'write:admin', pluginId: string) => `${kind}:honiplug:${pluginId}`;

export const isHoniPlugPermission = (permission: string) => permission.includes(':honiplug:');
