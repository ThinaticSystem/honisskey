/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { FormRequirement } from 'msie/adapter/dom.contract.js';
import { i18n } from '@/i18n.js';

/** Why an operation cannot be run now. The words of MSIE are in Japanese only, those of a `check` are of the plugin */
export function refusalText({ busy, run: { refusal } }: FormRequirement): string | undefined {
	if (busy || refusal == null) return undefined;

	const checks = refusal.unmet.flatMap(unmet => 'check' in unmet ? [unmet.check] : []);
	return checks.length > 0 ? checks.join('\n') : i18n.ts._honiplug.notNow;
}
