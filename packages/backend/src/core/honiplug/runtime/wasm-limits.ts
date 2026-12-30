/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Sets the largest size of the memories and tables of a core WebAssembly module, by rewriting its memory and
// table sections. Growing beyond fails inside the component, like running out of memory: the engine enforces
// it, so the component cannot get around it. Anything this does not understand is refused.

const PAGE_BYTES = 65_536;
const MAX_TABLE_ELEMENTS = 1_000_000;
const TABLE_SECTION = 4;
const MEMORY_SECTION = 5;

type Cursor = { bytes: Uint8Array; at: number };

function byte(cursor: Cursor): number {
	if (cursor.at >= cursor.bytes.length) throw new Error('truncated WebAssembly module');
	return cursor.bytes[cursor.at++];
}

/** Unsigned LEB128 of at most 32 bits */
function u32(cursor: Cursor): number {
	let value = 0;
	for (let shift = 0; shift < 35; shift += 7) {
		const next = byte(cursor);
		value += (next & 0x7f) * 2 ** shift;
		if (next < 0x80) return value;
	}

	throw new Error('number out of range in a WebAssembly module');
}

function leb(value: number): number[] {
	const out: number[] = [];
	let rest = value;

	do {
		out.push((rest % 128) + (rest >= 128 ? 128 : 0));
		rest = Math.floor(rest / 128);
	} while (rest > 0);

	return out;
}

function limits(cursor: Cursor, cap: number, what: string): number[] {
	const flags = byte(cursor);
	// 64-bit and shared memories have other flags
	if (flags !== 0 && flags !== 1) throw new Error(`unsupported kind of ${what}`);
	const min = u32(cursor);
	const max = flags === 1 ? u32(cursor) : cap;
	if (min > cap) throw new Error(`the component needs a ${what} larger than the limit`);
	return [1, ...leb(min), ...leb(Math.min(max, cap))];
}

function memories(payload: Uint8Array, capPages: number): { payload: number[]; count: number } {
	const cursor = { bytes: payload, at: 0 };
	const count = u32(cursor);
	const out = leb(count);
	for (let i = 0; i < count; i++) out.push(...limits(cursor, capPages, 'memory'));
	return { payload: out, count };
}

function tables(payload: Uint8Array): number[] {
	const cursor = { bytes: payload, at: 0 };
	const count = u32(cursor);
	const out = leb(count);

	for (let i = 0; i < count; i++) {
		const start = cursor.at;
		const type = byte(cursor);
		// `funcref` or `externref`, or a typed reference followed by its heap type
		if (type === 0x63 || type === 0x64) u32(cursor);
		else if (type !== 0x70 && type !== 0x6f) throw new Error('unsupported kind of table');
		out.push(...payload.subarray(start, cursor.at), ...limits(cursor, MAX_TABLE_ELEMENTS, 'table'));
	}

	return out;
}

export function capModule(module: Uint8Array, maxMemoryBytes: number): { bytes: Uint8Array; memories: number } {
	const capPages = Math.floor(maxMemoryBytes / PAGE_BYTES);
	const cursor = { bytes: module, at: 8 };
	const parts: Uint8Array[] = [module.subarray(0, 8)];
	let found = 0;

	while (cursor.at < module.length) {
		const start = cursor.at;
		const id = byte(cursor);
		const size = u32(cursor);
		if (cursor.at + size > module.length) throw new Error('truncated WebAssembly module');

		const payload = module.subarray(cursor.at, cursor.at + size);
		cursor.at += size;

		if (id !== TABLE_SECTION && id !== MEMORY_SECTION) {
			parts.push(module.subarray(start, cursor.at));
			continue;
		}

		let next: number[];
		if (id === TABLE_SECTION) {
			next = tables(payload);
		} else {
			const rewritten = memories(payload, capPages);
			next = rewritten.payload;
			found += rewritten.count;
		}

		parts.push(Uint8Array.from([id, ...leb(next.length), ...next]));
	}

	return { bytes: Buffer.concat(parts), memories: found };
}
