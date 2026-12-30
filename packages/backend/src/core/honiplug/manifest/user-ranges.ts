/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// The ranges of users a plugin may deal with, in one list. A host function names only what it uses an id for, and
// the ranges that serve that use answer. A new range is an entry here: the host functions do not change.

/**
 * `name`: ask what the user shows to the caller, or name them as the target of a record.
 * `address`: send to the user, or read their settings. A userEvent of a manifest declares which of these it goes to.
 * `addressInEvent`: send a message for one user while a core event is handled
 */
export type RangeUse = 'name' | 'address' | 'addressInEvent';

export type RangeContext = {
	/** Null for a visitor, a timer and a core event */
	callerId: string | null;
	/** The ids the params of the request or the core event name */
	subjects: ReadonlySet<string>;
	/** Which of these used the plugin within the time that one of its endpoints declares (at most an hour) */
	reachable: (userIds: string[]) => Promise<ReadonlySet<string>>;
};

export type UserRange = {
	uses: readonly RangeUse[];
	/** Which of `userIds` are in the range */
	among: (context: RangeContext, userIds: string[]) => ReadonlySet<string> | Promise<ReadonlySet<string>>;
};

// NOTE: in the order they are asked: a range is asked only about the ids that none before it has, so the ones
// that cost nothing come first
export const userRanges: Record<string, UserRange> = {
	caller: { uses: ['name', 'address'], among: ({ callerId }, userIds) => new Set(userIds.filter(id => id === callerId)) },
	subject: { uses: ['name', 'addressInEvent'], among: ({ subjects }, userIds) => new Set(userIds.filter(id => subjects.has(id))) },
	reachable: { uses: ['name', 'address'], among: ({ reachable }, userIds) => reachable(userIds) },
};

/** The names of the ranges that serve `use` */
export const rangesFor = (use: RangeUse): string[] => Object.entries(userRanges).filter(([, range]) => range.uses.includes(use)).map(([name]) => name);

/** The ids among `userIds` that are in one of the ranges named */
export async function usersInRanges(context: RangeContext, userIds: string[], names: readonly string[]): Promise<Set<string>> {
	const found = new Set<string>();
	for (const [name, range] of Object.entries(userRanges)) {
		if (!names.includes(name)) continue;

		const left = userIds.filter(id => !found.has(id));
		if (left.length === 0) break;
		for (const id of await range.among(context, left)) found.add(id);
	}

	return found;
}
