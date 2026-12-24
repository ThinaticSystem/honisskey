/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/**
 * An error whose message the host wrote for the plugin. Any other error that a host function runs into (of
 * the database, of the network with resolved addresses, of the filesystem) stays in the server's log.
 */
export class PluginHostError extends Error {}
