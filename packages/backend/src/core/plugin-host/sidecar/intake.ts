/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What goes over the channel of the executor, as pure checks: what a process may take of the server's thread and
// what each thing costs of it, how often what has no price may happen, the shape of its JSON before it is parsed, the types of every field that is used afterwards, and the one way a frame is written
// (`plugin-sidecar/frames.md`). The executor is not trusted. Nothing here does I/O or reads a clock.

/** A bucket that refills continuously at `perSecond` and holds at most one second's worth */
export type Budget = { take: (amount: number, nowMs: number) => boolean };

export function budget(perSecond: number, nowMs: number): Budget {
	let left = perSecond;
	let at = nowMs;
	return {
		take(amount, now) {
			left = Math.min(perSecond, left + Math.max(0, now - at) * perSecond / 1_000);
			at = now;
			if (amount > left) return false;
			left -= amount;
			return true;
		},
	};
}

/**
 * The time of the server's thread that one process may take, in microseconds: it comes back continuously, at most
 * one second's worth is saved, and what was done is taken even below zero. `owedMs` is how long until nothing is
 * owed.
 */
export type Wallet = { spend: (us: number, nowMs: number) => void; owedMs: (nowMs: number) => number };

export function wallet(usPerSecond: number, nowMs: number): Wallet {
	let left = usPerSecond;
	let at = nowMs;
	const refill = (now: number): void => {
		left = Math.min(usPerSecond, left + Math.max(0, now - at) * usPerSecond / 1_000);
		at = now;
	};
	return {
		spend(us, now) {
			refill(now);
			left -= us;
		},
		owedMs(now) {
			refill(now);
			return left < 0 ? Math.ceil(-left * 1_000 / usPerSecond) : 0;
		},
	};
}

/** Estimates of the thread time of a call to the host, by the few kinds that differ by much (see `BUDGET.runner.wallet`) */
export type CallPrices = { lightCallUs: number; callUs: number; heavyCallUs: number };

/** Asks the database, or sends an event: several times what a call that asks Valkey takes */
const HEAVY_CALL = /^(events|users|userSettings|moderation)\./;

export function callPrice(method: string, prices: CallPrices): number {
	// NOTE: a request to the outside takes about two of the others, mostly in the client of HTTP
	if (method === 'httpOut.send') return 2 * prices.heavyCallUs;
	if (HEAVY_CALL.test(method)) return prices.heavyCallUs;
	return method.startsWith('config.') ? prices.lightCallUs : prices.callUs;
}

/** Bytes of a string looked at one by one before `indexOf` is used: a native call costs more than that for short ones */
const NEAR_BYTES = 32;
const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, OPEN_ARRAY = 0x5b, OPEN_OBJECT = 0x7b, CLOSE_ARRAY = 0x5d, CLOSE_OBJECT = 0x7d;

/** Where the string that starts at `from` closes; the end of the text when it does not */
function endOfString(body: Buffer, from: number): number {
	for (let at = from; ;) {
		const near = Math.min(body.length, at + NEAR_BYTES);
		while (at < near && body[at] !== QUOTE && body[at] !== BACKSLASH) at++;
		if (at < near) {
			if (body[at] === QUOTE) return at;
			at += 2;
			continue;
		}
		const quote = body.indexOf(QUOTE, at);
		if (quote === -1) return body.length;
		let escapes = 0;
		while (body[quote - 1 - escapes] === BACKSLASH) escapes++;
		if (escapes % 2 === 0) return quote;
		at = quote + 1;
	}
}

/**
 * Looks at a JSON text before it is parsed: how deep it nests and about how many values it holds. Strings are
 * skipped with `indexOf`, so that the cost of a frame that is one large string stays small. Returns what is
 * wrong, or null. Whether the text is JSON at all is left to the parser.
 */
export function shapeProblem(body: Buffer, maxDepth: number, maxValues: number): string | null {
	let depth = 0;
	let values = 0;
	for (let i = 0; i < body.length; i++) {
		const byte = body[i];
		if (byte === QUOTE) {
			i = endOfString(body, i + 1);
		} else if (byte === OPEN_ARRAY || byte === OPEN_OBJECT) {
			if (++depth > maxDepth) return `nested deeper than ${maxDepth}`;
			if (++values > maxValues) return `more than ${maxValues} values`;
		} else if (byte === CLOSE_ARRAY || byte === CLOSE_OBJECT) {
			depth--;
		} else if (byte === COMMA) {
			if (++values > maxValues) return `more than ${maxValues} values`;
		}
	}
	return null;
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type ExecutorMessage =
	| { t: 'ready'; compatibility: string; refused: string[]; vmDataKiB: number | null }
	| { t: 'created'; inst: number }
	| { t: 'createFailed'; inst: number; why: 'failed' | 'stale' | 'refused'; error: string }
	| { t: 'host'; call: number; inst: number; id: number; method: string; args: unknown[] }
	| { t: 'log'; id: number; level: LogLevel; message: string; attributes: string | null }
	| { t: 'done'; id: number; why: 'answer' | 'trap' | 'limit' | 'stale' | 'refused'; ok: boolean; trap: boolean; value: unknown; error: unknown; droppedLogs: number }
	| { t: 'pong'; n: number };

export type Checked = { ok: true; message: ExecutorMessage } | { ok: false; problem: string };

export type CheckLimits = { arguments: number; errorChars: number; nameChars: number };

/** Cut to `max`, and never in the middle of an emoji */
const cut = (text: string, max: number): string => text.slice(0, max).toWellFormed();

const METHOD = /^[A-Za-z]{1,32}\.[A-Za-z]{1,32}$/;
const SHA256 = /^[0-9a-f]{64}$/;
const DECIMAL = /^[0-9]{1,20}$/;
const U64_MAX = 2n ** 64n - 1n;
/** Of the nesting of what is sent */
const SEND_DEPTH = 127;

const isWhole = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) >= 0;
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isOneOf = <TValue extends string>(value: unknown, values: readonly TValue[]): value is TValue => (values as readonly unknown[]).includes(value);

const isText = (value: unknown): boolean => typeof value === 'string';
const isTexts = (value: unknown): boolean => Array.isArray(value) && value.every(isText);
const isU32 = (value: unknown): boolean => isWhole(value) && value < 2 ** 32;
const isBound = (value: unknown): boolean => isObject(value) && (value.tag === 'unbounded' || ((value.tag === 'inclusive' || value.tag === 'exclusive') && Number.isFinite(value.val)));
const isHeader = (value: unknown): boolean => isObject(value) && isText(value.name) && isText(value.value);

/** What an argument of a host call is, after `null` and `$u64` are decoded. `json` is a text that the server parses */
const KINDS = {
	text: isText,
	json: isText,
	texts: isTexts,
	bool: (value: unknown) => typeof value === 'boolean',
	number: (value: unknown) => Number.isFinite(value),
	u32: isU32,
	u64: (value: unknown) => typeof value === 'bigint',
	bound: isBound,
	headers: (value: unknown) => Array.isArray(value) && value.every(isHeader),
	optionalText: (value: unknown) => value === undefined || isText(value),
	optionalU32: (value: unknown) => value === undefined || isU32(value),
	optionalU64: (value: unknown) => value === undefined || typeof value === 'bigint',
} satisfies Record<string, (value: unknown) => boolean>;

/** The methods a component can call, with their arguments as `plugin-sidecar/src/host.rs` writes them */
const HOST_ARGUMENTS: Readonly<Record<string, readonly (keyof typeof KINDS)[]>> = {
	'kv.get': ['text'],
	'kv.set': ['text', 'text', 'optionalU64', 'bool'],
	'kv.delete': ['texts'],
	'kv.expire': ['text', 'u64'],
	'index.add': ['text', 'number', 'text'],
	'index.remove': ['text', 'texts'],
	'index.count': ['text', 'bound', 'bound'],
	'index.range': ['text', 'bound', 'bound', 'bool', 'u32', 'optionalU32'],
	'index.removeRange': ['text', 'bound', 'bound'],
	'events.sendToUser': ['text', 'text', 'json'],
	'events.publish': ['text', 'text', 'json', 'optionalText'],
	'events.publishTo': ['text', 'text', 'text', 'json', 'optionalText'],
	'users.exists': ['text'],
	'users.visibleToCaller': ['texts', 'bool'],
	'users.getLite': ['texts'],
	'policies.getOfCaller': ['text'],
	'config.get': [],
	'config.isSet': ['text'],
	'config.isEnabled': [],
	'userSettings.get': ['text'],
	'moderation.log': ['text', 'optionalText', 'json'],
	'httpOut.send': ['text', 'text', 'headers', 'optionalText'],
};

/**
 * About how many values a JSON text holds: what parsing it, sending it on and parsing it again takes goes with them.
 * Zero for a text that is refused by its length, and no more than `limit.values`, at which it is refused
 */
export function jsonValues(text: string, limit: { chars: number; values: number }): number {
	if (text.length > limit.chars) return 0;
	let values = 0;
	for (let at = 0; at < text.length && values < limit.values; at++) {
		const code = text.charCodeAt(at);
		if (code === COMMA || code === OPEN_ARRAY || code === OPEN_OBJECT) {
			values++;
		} else if (code === QUOTE) {
			for (;;) {
				at = text.indexOf('"', at + 1);
				if (at === -1) return values;
				let escapes = 0;
				while (text.charCodeAt(at - 1 - escapes) === BACKSLASH) escapes++;
				if (escapes % 2 === 0) break;
			}
		}
	}
	return values;
}

/** The same of the JSON texts among the arguments of a host call */
export function argumentValues(method: string, args: readonly unknown[], limit: { chars: number; values: number }): number {
	return HOST_ARGUMENTS[method].reduce((sum, kind, i) => kind === 'json' ? sum + jsonValues(args[i] as string, limit) : sum, 0);
}

const bad = (problem: string): Checked => ({ ok: false, problem });
const good = (message: ExecutorMessage): Checked => ({ ok: true, message });

/** `option::none` arrives as null and `u64` as `{ $u64 }`: the host expects undefined and BigInt, as from jco */
function argument(value: unknown): { ok: true; value: unknown } | { ok: false } {
	if (value === null) return { ok: true, value: undefined };
	if (!isObject(value) || !('$u64' in value)) return { ok: true, value };
	const text = value.$u64;
	if (typeof text !== 'string' || !DECIMAL.test(text) || BigInt(text) > U64_MAX) return { ok: false };
	return { ok: true, value: BigInt(text) };
}

/** A failure of the component: a text, or `{ tag, val }` of an endpoint */
function failureOf(error: unknown, limits: CheckLimits): { ok: true; value: unknown } | { ok: false } {
	if (typeof error === 'string') return { ok: true, value: cut(error, limits.errorChars) };
	if (!isObject(error) || typeof error.tag !== 'string' || typeof error.val !== 'string') return { ok: false };
	return { ok: true, value: { tag: cut(error.tag, limits.nameChars), val: cut(error.val, limits.errorChars) } };
}

/**
 * Checks the types of a parsed frame. `issued` is the highest number this server has handed out for a call or an
 * instance: a larger one cannot be an answer to anything.
 */
export function check(frame: unknown, issued: number, limits: CheckLimits): Checked {
	if (!isObject(frame)) return bad('a frame that is not an object');
	const ours = (value: unknown): value is number => isWhole(value) && value <= issued;
	switch (frame.t) {
		case 'ready': {
			const { compatibility, refused, memory } = frame;
			if (typeof compatibility !== 'string' || !SHA256.test(compatibility)) return bad('`ready` without a compatibility value');
			if (!Array.isArray(refused) || !refused.every(name => typeof name === 'string')) return bad('`ready` without a list of what is refused');
			const data = isObject(memory) && isWhole(memory.vmDataKiB) ? memory.vmDataKiB : null;
			return good({ t: 'ready', compatibility, refused: refused.map(name => cut(name, limits.nameChars)), vmDataKiB: data });
		}
		case 'created':
			return ours(frame.inst) ? good({ t: 'created', inst: frame.inst }) : bad('an instance number that was not handed out');
		case 'createFailed': {
			const { inst, why, error } = frame;
			if (!ours(inst)) return bad('an instance number that was not handed out');
			if (!isOneOf(why, ['failed', 'stale', 'refused'] as const)) return bad('a failure to create of an unknown kind');
			if (typeof error !== 'string') return bad('a failure to create without its text');
			return good({ t: 'createFailed', inst, why, error: cut(error, limits.errorChars) });
		}
		case 'host': {
			const { call, inst, id, method, args } = frame;
			if (!ours(inst) || !ours(id)) return bad('a host call with a number that was not handed out');
			if (!isWhole(call)) return bad('a call number that is not a whole number');
			if (typeof method !== 'string' || !METHOD.test(method)) return bad('a method name of the wrong form');
			if (!Array.isArray(args) || args.length > limits.arguments) return bad('arguments that are not a short list');
			const decoded = args.map(argument);
			if (!decoded.every(found => found.ok)) return bad('a `$u64` that is not one');
			const values = decoded.map(found => (found as { value: unknown }).value);
			if (!Object.hasOwn(HOST_ARGUMENTS, method)) return bad('a method that no component can call');
			const kinds = HOST_ARGUMENTS[method];
			if (values.length !== kinds.length || !kinds.every((kind, i) => KINDS[kind](values[i]))) return bad(`arguments of \`${method}\` that are not of its types`);
			return good({ t: 'host', call, inst, id, method, args: values });
		}
		case 'log': {
			const { id, message, attributes } = frame;
			// NOTE: the executor writes the level as `level::info` (`frames.md` section 4); the short form is read too
			const level = typeof frame.level === 'string' ? frame.level.replace(/^level::/, '') : frame.level;
			if (!ours(id)) return bad('a log line with a number that was not handed out');
			if (!isOneOf(level, ['debug', 'info', 'warn', 'error'] as const)) return bad('a log line of an unknown level');
			if (typeof message !== 'string' || (attributes !== null && typeof attributes !== 'string')) return bad('a log line of the wrong form');
			return good({ t: 'log', id, level, message, attributes });
		}
		case 'done': {
			const { id, why, ok, trap, value, error, info } = frame;
			if (!ours(id)) return bad('a result with a number that was not handed out');
			if (!isOneOf(why, ['answer', 'trap', 'limit', 'stale', 'refused'] as const)) return bad('a result of an unknown kind');
			if (typeof ok !== 'boolean' || typeof trap !== 'boolean') return bad('a result without its two bools');
			if (trap !== (why === 'trap' || why === 'limit') || (ok && why !== 'answer')) return bad('a result whose `why`, `ok` and `trap` disagree');
			if (value !== undefined && typeof value !== 'string') return bad('an answer that is not a text');
			const failure = ok ? { ok: true as const, value: undefined } : failureOf(error, limits);
			if (!failure.ok) return bad('a failure of the wrong form');
			const dropped = isObject(info) && isWhole(info.droppedLogs) ? info.droppedLogs : 0;
			return good({ t: 'done', id, why, ok, trap, value, error: failure.value, droppedLogs: dropped });
		}
		case 'pong':
			return isWhole(frame.n) ? good({ t: 'pong', n: frame.n }) : bad('a pong without its number');
		default:
			return bad('a frame of an unknown kind');
	}
}

/** A copy that can be sent: no half of an emoji (the executor would end), `u64` as a text, not too deep */
function sendable(value: unknown, depth: number): unknown {
	// NOTE: going through UTF-8 replaces a surrogate without its partner; `JSON.stringify` writes it as an escape
	if (typeof value === 'string') return Buffer.from(value).toString();
	if (typeof value === 'bigint') {
		if (value < 0n || value > U64_MAX) throw new Error('not a u64');
		return { $u64: String(value) };
	}
	if (typeof value !== 'object' || value === null) return value;
	if (depth > SEND_DEPTH) throw new Error('nested too deeply');
	if (Array.isArray(value)) return value.map(item => sendable(item, depth + 1));
	return Object.fromEntries(Object.entries(value).map(([key, item]) => [Buffer.from(key).toString(), sendable(item, depth + 1)]));
}

/**
 * One frame: its length in 4 bytes and that much JSON. Null when it cannot be sent: more than `maxBytes` of
 * JSON (the executor would end), or a value that a frame cannot carry.
 */
export function encode(message: Record<string, unknown>, maxBytes: number): Buffer | null {
	let body: Buffer;
	try {
		body = Buffer.from(JSON.stringify(sendable(message, 1)));
	} catch {
		return null;
	}
	if (body.length > maxBytes) return null;
	const header = Buffer.allocUnsafe(4);
	header.writeUInt32LE(body.length, 0);
	return Buffer.concat([header, body]);
}
