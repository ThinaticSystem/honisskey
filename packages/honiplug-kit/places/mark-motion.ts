/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

/** Where one emoji comes out of an avatar, and how it flies */
export type MarkMotion = {
	/** From -1 (left) to 1 (right) */
	start: number;
	/** How far it goes to the side (em) */
	x: number;
	/** How much it sways (em) */
	sway: number;
	/** In degrees */
	rotate: number;
	size: number;
};

/** Two that come out one after the other are this far apart, or they look like one */
const MIN_GAP = 0.7;

/** A place away from the last one */
export function pickStart(last: number | null, random = Math.random): number {
	const picked = random() * 2 - 1;
	if (last == null || Math.abs(picked - last) >= MIN_GAP) return picked;

	// Again, in what is left on both sides of the last one
	const left = Math.max(0, last - MIN_GAP + 1);
	const right = Math.max(0, 1 - (last + MIN_GAP));
	const position = random() * (left + right);
	return position < left ? position - 1 : last + MIN_GAP + (position - left);
}

/** Flies outwards, to the side where it comes out. Near the middle, to either */
export function pickMotion(last: number | null): MarkMotion {
	const start = pickStart(last);
	const side = Math.abs(start) < 0.15 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(start);
	return {
		start,
		x: side * (0.4 + Math.random()),
		sway: 0.15 + Math.random() * 0.3,
		rotate: side * (10 + Math.random() * 25),
		size: 0.75 + Math.random() * 0.5,
	};
}
