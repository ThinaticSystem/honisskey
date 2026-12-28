/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How much of a plugin the server's thread works on. Checking, compiling, parsing and serialising take time
// in proportion to sizes that a plugin chooses, and nothing else runs meanwhile. So every such size is bounded
// here: all the numbers are in one table, and there is one function for each direction.
//
//   `declarationProblem`  what a manifest declares, before anything else reads it
//   `inputProblem`        a value a plugin is given (a request, settings, an index range), before it is read
//   `admitOutput`         what a plugin returns or passes to the host, before it is read
//
// The numbers aim at one check taking at most 50ms and one plugin's schemas compiling in at most 100ms on the
// two cores of a small server.

const KIB = 1024;

export const BUDGET = {
	manifest: {
		bytes: 64 * KIB,
		componentBytes: 64 * KIB * KIB,
		/** JSON values, nesting, keys or items in one place, and lengths, anywhere in a manifest */
		values: 20_000,
		depth: 24,
		entries: 256,
		stringChars: 4096,
		keyChars: 128,
		endpoints: 32,
		upstreams: 16,
		/** Channels, events of a channel, user events, policies */
		named: 64,
		timers: 16,
		requires: 64,
		moderationLogTypes: 64,
		achievements: 64,
	},
	/** All `params`, `config` and `userSettings` of one manifest together, unless it says otherwise */
	schema: {
		/** Schema objects: each root, property, `items` and `anyOf` branch */
		nodes: 256,
		/** Of one object */
		properties: 64,
		/** Of one `enum` */
		enumValues: 64,
		enumValuesInAll: 1024,
		/** The root is 1 */
		depth: 8,
		/** Of one `anyOf` */
		branches: 4,
		/** A larger `maxItems` cannot be declared: no value may have more (see `input.arrayItems`) */
		arrayItems: 1024,
		/** Of all `default` values, as JSON. They are copied for every request */
		defaultChars: 16 * KIB,
	},
	/** One value a plugin is given */
	input: {
		/** Of all strings and keys. A declared string of 65,536 characters has to fit, with what is around it */
		chars: 128 * KIB,
		values: 4096,
		/** Objects and arrays inside each other */
		depth: 16,
		/** Of one array, also where the schema declares no `maxItems` */
		arrayItems: 1024,
	},
	output: {
		/** The JSON an endpoint answers with */
		result: { chars: KIB * KIB, values: 32_768 },
		/** The JSON of an event, a channel message, a moderation log or the attributes of a log line */
		message: { chars: 64 * KIB, values: 4096 },
		/** The JSON of a channel message for one user (`events.publish-to`) */
		directMessage: { chars: 64 * KIB, values: 4096 },
		/** Objects and arrays inside each other, in either */
		depth: 16,
		/** Of all strings of one host call (also a stored value, an outgoing request) or of one failure */
		argumentChars: 256 * KIB,
		/** Of one list in a host call */
		listItems: 1024,
	},
	/**
	 * What one `index.range` gives a plugin (checked with `inputProblem`): the members and their length.
	 * `bytes` is counted in Valkey (plugin-index.ts), so that nothing over it ever reaches the server.
	 */
	indexRange: { bytes: KIB * KIB, chars: KIB * KIB, values: 10_001, depth: 2, arrayItems: 10_000 },
	/** A plugin's screen (`client/`), read and hashed once when the server starts (plugin-files.ts) */
	client: {
		files: 256,
		directories: 64,
		/** Of a name below the plugin's directory, such as `client/assets/a.png` */
		pathChars: 200,
		fileBytes: 8 * KIB * KIB,
		totalBytes: 16 * KIB * KIB,
		/** Of the lists of `client` in the manifest */
		pages: 32,
		coreApi: 64,
		widgets: 16,
		/** Of one page */
		alternatives: 4,
		/** Of one page or widget */
		titles: 4,
		/** Of one navigation item or widget */
		policies: 8,
		/** Of the key of an item of the navigation bar */
		navKeyChars: 64,
		/** Plugins whose navigation items one admin can put in order */
		ordered: 1024,
	},
	/** `locale.<language>.json` */
	locale: {
		files: 64,
		bytes: 256 * KIB,
		/** The parsed value of one file (checked with `inputProblem`): its words and their nesting */
		value: { chars: 256 * KIB, values: 4096, depth: 8, arrayItems: 1024 },
		/** Its `_manifest` group, which the host keeps and lists (checked with `inputProblem`) */
		manifestTexts: { chars: 32 * KIB, values: 1024, depth: 8, arrayItems: 1024 },
	},
	/**
	 * All plugins of the server together (checked with `totalsProblem`). A plugin that does not fit beside the
	 * ones before it, in the order of the directory names, is not loaded.
	 */
	all: {
		/** What stays in memory to be served: files of `client/` and locale files */
		heldBytes: 64 * KIB * KIB,
		/** What the admin list says about them, as JSON */
		listBytes: 4 * KIB * KIB,
		/** What every document says about their screens (`pluginClients`), as written into HTML */
		bootBytes: 256 * KIB,
	},
	/**
	 * Words built for browsers and kept by each server process, all plugins together (PluginAssetServerService):
	 * anyone may ask for them, any number of times. The words of one language come from at most four locale
	 * files, about 1 MiB with `locale.bytes`, so eight of the largest fit. More than that asked for in turn is
	 * built again each time.
	 */
	words: { keptBytes: 8 * KIB * KIB },
	/** What a plugin is given about a core event (checked with `inputProblem`): a few user ids */
	coreEvent: { chars: 256, values: 8, depth: 2, arrayItems: 4 },
	upstream: { responseBytes: KIB * KIB },
	log: { linesPerMinute: 120, messageChars: 2000 },
	/** Per user and hour */
	rate: { userSettingsSavesPerHour: 20 },
	/**
	 * How long what was read of an approval can start code (`ms`), and how much longer than that the answer of a
	 * revocation is held back (`marginMs`). Every process of a server goes by the same values. See plugin-permit.ts
	 */
	permit: { ms: 1000, marginMs: 500 },
	/** How often a process that has a plugin running looks in the database for a revocation it did not hear of */
	revocationCheckMs: 5_000,
	/** The most users one `users.get-lite` may ask for, as a list endpoint of the server gives at most */
	getLiteUsers: 100,
	/** Whether the database or Valkey is what failed, asked by the host itself after a failure of a plugin */
	health: {
		probeMs: 1_000,
		/** A failure of a server this long before counts the same as one that does not answer now */
		troubleWindowMs: 5_000,
	},
	halt: {
		/** Of the reason that is kept and shown; a plugin chooses a part of it */
		reasonChars: 1_000,
		/** Of the reason inside the notification */
		noticeChars: 300,
		/** Administrators are told of one plugin at most once in this time */
		noticeEveryMs: 60 * 60 * 1000,
	},
	/** Core events on their way to a plugin (plugin-events.ts) */
	events: {
		/** Waiting in one process for one plugin; over it the oldest is thrown away */
		waiting: 256,
		/** Waiting in Valkey for a process that runs plugins, of one plugin; over it the oldest is thrown away */
		forwarded: 1000,
		/** Since it happened; an older event is thrown away */
		maxAgeMs: 60 * 60 * 1000,
		/** How often a process that runs plugins looks for forwarded events it was not told of */
		takeEveryMs: 5_000,
	},
	/**
	 * Of running a component (plugin-runtime.ts, which also keeps numbers of its own: instances of 256 MiB, 30s for
	 * a call)
	 */
	runner: {
		call: {
			/** How long a request waits while the instances are tried again, unless the caller says */
			prepareWaitMs: 5_000,
			/**
			 * How long a request waits for a free instance, unless the caller says, before it is answered as busy. Far
			 * above what a call takes, so that a short burst is not refused, and short enough that a screen which sends
			 * the request again for 8s gets several tries within that time
			 */
			waitMs: 2_000,
			/** Requests of one plugin that may wait in one process. Each holds its params: at most 8 Mi characters together */
			maxWaiting: 64,
		},
		/** When the instances do not start */
		supervision: {
			/** Before it is started again after a failure; the last one is used from then on */
			backoffMs: [100, 400, 1_600],
			/** This many failures within the window, or this many without a successful call in between, and it is given up */
			failures: 3,
			failureWindowMs: 60_000,
			failuresWithoutSuccess: 5,
			/**
			 * Before it is tried again when the machine, not the plugin, is to blame: the first pause, doubled with each try
			 * in a row up to the largest. Not counted. A core event that did not start waits the same way (plugin-events.ts)
			 */
			environmentFirstPauseMs: 1_000,
			environmentPauseMs: 30_000,
			/** For the approval and what `init` is given (read from the database); one that does not come is the machine's */
			contextMs: 10_000,
			/** This many counted failures within `dayMs`, and it is given up: one that answers but always fails later */
			failuresPerDay: 20,
			dayMs: 24 * 60 * 60 * 1000,
		},
	},
} as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

//#region Declaration

// NOTE: the database stores neither NUL nor half of a surrogate pair, so approving or saving such a text would fail
const isStorable = (text: string): boolean => !text.includes('\0') && !/\p{Surrogate}/u.test(text);
const UNSTORABLE = 'a key or a text holds NUL or half of a surrogate pair';

/** Why a value the database is to keep cannot be kept, or null. For values already within a budget */
export function unstorableProblem(value: unknown): string | null {
	let found = false;
	JSON.stringify(value, (key, item: unknown) => {
		found ||= !isStorable(key) || (typeof item === 'string' && !isStorable(item));
		return item;
	});
	return found ? UNSTORABLE : null;
}

/** Names that would reach the prototype of an object built from the manifest */
export const FORBIDDEN_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/** Bounds on the JSON as a whole. Iterative: the input may be very deep */
function shapeProblem(manifest: unknown): string | null {
	const limit = BUDGET.manifest;
	const pending: [unknown, number][] = [[manifest, 0]];
	let values = 0;
	while (pending.length > 0) {
		const [value, depth] = pending.pop()!;
		if (++values > limit.values) return `more than ${limit.values} values`;
		if (depth > limit.depth) return `nested deeper than ${limit.depth}`;
		if (typeof value === 'string' && value.length > limit.stringChars) return `a string longer than ${limit.stringChars}`;
		if (typeof value === 'string' && !isStorable(value)) return UNSTORABLE;
		if (typeof value !== 'object' || value === null) continue;
		const entries = Object.entries(value);
		if (entries.length > limit.entries) return `more than ${limit.entries} entries in one place`;
		for (const [key, item] of entries) {
			if (!isStorable(key)) return UNSTORABLE;
			if (FORBIDDEN_KEYS.has(key) || key.length > limit.keyChars) return `the key "${key.slice(0, 32)}" is not allowed`;
			pending.push([item, depth + 1]);
		}
	}
	return null;
}

/** The schemas of a manifest of any shape, with where they are */
function schemasOf(manifest: unknown): [string, unknown][] {
	if (!isObject(manifest)) return [];
	const endpoints = isObject(manifest.endpoints) ? Object.entries(manifest.endpoints) : [];
	return [
		...endpoints.map(([name, endpoint]): [string, unknown] => [`endpoint "${name}" params`, isObject(endpoint) ? endpoint.params : undefined]),
		['config', manifest.config],
		['userSettings', manifest.userSettings],
	];
}

/** How large and how involved the schemas are, which decides how long compiling and checking them takes */
function schemaBudgetProblem(manifest: unknown): string | null {
	const limit = BUDGET.schema;
	const pending: [string, unknown, number][] = schemasOf(manifest).map(([where, schema]) => [where, schema, 1]);
	let nodes = 0;
	let enumValues = 0;
	let defaultChars = 0;
	while (pending.length > 0) {
		const [where, schema, depth] = pending.pop()!;
		if (!isObject(schema)) continue;
		if (++nodes > limit.nodes) return `more than ${limit.nodes} schemas in the manifest`;
		if (depth > limit.depth) return `${where}: schemas nested deeper than ${limit.depth}`;
		if (Array.isArray(schema.enum)) {
			if (schema.enum.length > limit.enumValues) return `${where}: an \`enum\` of more than ${limit.enumValues} values`;
			enumValues += schema.enum.length;
			if (enumValues > limit.enumValuesInAll) return `more than ${limit.enumValuesInAll} \`enum\` values in the manifest`;
		}
		if (schema.default !== undefined) {
			defaultChars += JSON.stringify(schema.default).length;
			if (defaultChars > limit.defaultChars) return `the \`default\` values of the manifest are longer than ${limit.defaultChars} characters`;
		}
		if (typeof schema.maxItems === 'number' && schema.maxItems > limit.arrayItems) return `${where}: \`maxItems\` above ${limit.arrayItems}`;
		if (isObject(schema.properties)) {
			const properties = Object.values(schema.properties);
			if (properties.length > limit.properties) return `${where}: an object with more than ${limit.properties} properties`;
			for (const property of properties) pending.push([where, property, depth + 1]);
		}
		if (schema.items !== undefined) pending.push([where, schema.items, depth + 1]);
		if (Array.isArray(schema.anyOf)) {
			if (schema.anyOf.length > limit.branches) return `${where}: \`anyOf\` takes at most ${limit.branches} schemas`;
			for (const branch of schema.anyOf) pending.push([where, branch, depth + 1]);
		}
	}
	return null;
}

/** Why a parsed manifest.json is over the budget, or null. Runs before anything else looks into it */
export function declarationProblem(manifest: unknown): string | null {
	return shapeProblem(manifest) ?? schemaBudgetProblem(manifest);
}

//#endregion

//#region All plugins

export type Totals = Record<keyof typeof BUDGET.all, number>;

/** Adds what one plugin takes to `used`, or says why it does not fit and then adds nothing */
export function totalsProblem(used: Totals, taken: Totals): string | null {
	const names = Object.keys(BUDGET.all) as (keyof Totals)[];
	const over = names.find(name => used[name] + taken[name] > BUDGET.all[name]);
	if (over !== undefined) return `the plugins of this server together may take ${BUDGET.all[over]} ${over}: this one needs ${taken[over]} and ${BUDGET.all[over] - used[over]} are left`;
	for (const name of names) used[name] += taken[name];
	return null;
}

//#endregion

//#region Input

type InputLimit = Record<keyof typeof BUDGET.input, number>;

/**
 * Why a value is too much to give to a plugin, or null. Runs before the value is checked against a schema (or
 * read in any other way), so that this check and that one take a bounded time.
 */
export function inputProblem(value: unknown, limit: InputLimit = BUDGET.input): string | null {
	/** A value and the number of objects and arrays it is in */
	const pending: [unknown, number][] = [[value, 0]];
	let values = 0;
	let chars = 0;
	while (pending.length > 0) {
		const [item, depth] = pending.pop()!;
		if (++values > limit.values) return `more than ${limit.values} values`;
		if (typeof item === 'string') chars += item.length;
		if (typeof item === 'object' && item !== null) {
			if (depth >= limit.depth) return `nested deeper than ${limit.depth}`;
			if (Array.isArray(item)) {
				if (item.length > limit.arrayItems) return `an array of more than ${limit.arrayItems} items`;
				for (const child of item) pending.push([child, depth + 1]);
			} else {
				for (const key in item) {
					chars += key.length;
					pending.push([(item as Record<string, unknown>)[key], depth + 1]);
					// Stop at once: an object can have very many keys
					if (values + pending.length > limit.values) return `more than ${limit.values} values`;
				}
			}
		}
		if (chars > limit.chars) return `more than ${limit.chars} characters`;
	}
	return null;
}

//#endregion

//#region Output

export type Admitted = { ok: true; value: unknown } | { ok: false; problem: string };

const refused = (problem: string): Admitted => ({ ok: false, problem });

const QUOTE = 0x22, BACKSLASH = 0x5c, COMMA = 0x2c, OPEN_ARRAY = 0x5b, CLOSE_ARRAY = 0x5d, OPEN_OBJECT = 0x7b, CLOSE_OBJECT = 0x7d;
const isSpace = (code: number): boolean => code === 0x20 || code === 0x09 || code === 0x0a || code === 0x0d;

/** Counts the nesting and the values of a JSON text without building them */
function jsonTextProblem(text: string, maxValues: number): string | null {
	const maxDepth = BUDGET.output.depth;
	let depth = 0;
	let values = 1;
	/** Just after `[` or `{`: what follows is a first item, unless it closes again */
	let opened = false;
	for (let i = 0; i < text.length; i++) {
		const code = text.charCodeAt(i);
		if (isSpace(code)) continue;
		if (opened && code !== CLOSE_ARRAY && code !== CLOSE_OBJECT) values++;
		opened = false;
		if (code === QUOTE) {
			for (i++; i < text.length && text.charCodeAt(i) !== QUOTE; i++) {
				if (text.charCodeAt(i) === BACKSLASH) i++;
			}
		} else if (code === OPEN_ARRAY || code === OPEN_OBJECT) {
			if (++depth > maxDepth) return `nested deeper than ${maxDepth}`;
			opened = true;
		} else if (code === CLOSE_ARRAY || code === CLOSE_OBJECT) {
			depth--;
		} else if (code === COMMA) {
			values++;
		}
		if (values > maxValues) return `more than ${maxValues} values`;
	}
	return null;
}

/** Arguments of a host call, or a failure: strings, lists and records as the component's interface types them */
function argumentsProblem(value: unknown): string | null {
	const limit = BUDGET.output;
	const pending: unknown[] = [value];
	let chars = 0;
	while (pending.length > 0) {
		const item = pending.pop();
		if (typeof item === 'string') chars += item.length;
		if (Array.isArray(item)) {
			if (item.length > limit.listItems) return `a list of more than ${limit.listItems} items`;
			for (const child of item) pending.push(child);
		} else if (isObject(item)) {
			for (const child of Object.values(item)) pending.push(child);
		}
		if (chars > limit.argumentChars) return `more than ${limit.argumentChars} characters`;
	}
	return null;
}

/**
 * Everything a plugin returns or passes to the host goes through here before the server reads it.
 * `result` and `message` are JSON texts, which are measured before they are parsed; `arguments` is any value
 * the component's interface carries, which comes back as it is.
 */
export function admitOutput(as: 'result' | 'message' | 'directMessage' | 'arguments', output: unknown): Admitted {
	if (as === 'arguments') {
		const problem = argumentsProblem(output);
		return problem == null ? { ok: true, value: output } : refused(problem);
	}
	const limit = BUDGET.output[as];
	if (typeof output !== 'string') return refused('not a string');
	if (output.length > limit.chars) return refused(`more than ${limit.chars} characters`);
	const problem = jsonTextProblem(output, limit.values);
	if (problem != null) return refused(problem);
	try {
		return { ok: true, value: JSON.parse(output) };
	} catch {
		// The parser's message quotes the text
		return refused('not JSON');
	}
}

//#endregion
