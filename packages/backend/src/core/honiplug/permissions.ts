/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const pluginPermission = (kind: 'read' | 'write' | 'write:admin', pluginId: string) => `${kind}:plugin:${pluginId}`;

export const isPluginPermission = (permission: string) => permission.includes(':plugin:');
