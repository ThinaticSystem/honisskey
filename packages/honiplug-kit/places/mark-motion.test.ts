/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { expect, test } from 'vitest';
import { pickStart } from './mark-motion.js';

test('each comes out within the avatar, away from the last one', () => {
	let last: number | null = null;
	for (let i = 0; i < 1000; i++) {
		const next = pickStart(last);
		expect(Math.abs(next)).toBeLessThanOrEqual(1);
		if (last != null) expect(Math.abs(next - last)).toBeGreaterThanOrEqual(0.7 - 1e-9);
		last = next;
	}
});
