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
	 * Limits of the executor that runs a component in a process of its own (`plugin-sidecar/frames.md`).
	 * Only the runner of `MISSKEY_PLUGIN_RUNNER=sidecar` reads it, but for the pauses of `supervision` before what
	 * the server's side kept from starting is tried again: `PluginRuntime` keeps numbers of its own (instances of
	 * 256 MiB, 30s for a call, no limit on waiting)
	 */
	runner: {
		/** One process of the executor, which runs the instances of one plugin */
		process: { dataMiB: 512, loadDataMiB: 1024, baseMiB: 60, threads: 2, tickMs: 10, frameKiB: 4 * KIB },
		instance: {
			/** The largest a plugin may have, and what it has when it says nothing */
			memoryMiB: 128,
			minMemoryMiB: 32,
			/** Time the plugin's own code may run in one call */
			runMs: 1000,
			hostCopyKiB: 4 * KIB,
			handles: 10_000,
			tableElements: 100_000,
			randomBytes: 64 * KIB,
			logLines: 50,
			/** Where the executor cuts a message and the attributes; the server then cuts to the characters below */
			logTextBytes: 12 * KIB,
			logMessageChars: 2000,
			logAttributeChars: 4000,
			recycleAfterCalls: 500,
		},
		/** One request */
		call: {
			/** For a free instance: when all are busy, the call is refused at once */
			waitMs: 0,
			/** For the plugin to be ready (its code made and its instances started), for a call that does not wait */
			prepareWaitMs: 5_000,
			hostCalls: 100_000,
			/**
			 * All frames of one request, and all replies to it: what goes over ends that request only. The runner that
			 * runs a plugin in the server's own process has no such limit, so ordinary use must not come near it
			 */
			sentKiB: 32 * KIB,
			replyKiB: 32 * KIB,
		},
		/** Time on the clock that the server gives one `create`, `init` or call, whatever it waits for */
		elapsedMs: { create: 60_000, init: 10_000, call: 30_000 },
		/** Making the machine code of a component ahead of running it (sidecar/machine-code.ts) */
		compile: {
			/** Of one `compile`, from when it has the queue; the wait for the queue has no limit */
			deadlineMs: 300_000,
			/** Of memory that has to be available for `compile` to start its work (a peak of about 460 MiB) */
			availableMiB: 600,
			/** Of the process of `compile` */
			nice: 10,
			/** From the start of the `serve` that checks the code to its `ready` */
			checkDeadlineMs: 30_000,
			/** Half-written files older than this are removed */
			temporaryMs: 24 * 60 * 60 * 1000,
			/** A directory of another version not used, and the code of a component not installed, this long are removed */
			unusedMs: 7 * 24 * 60 * 60 * 1000,
			/** Of the reason a process writes to its standard error */
			stderrBytes: 8 * KIB,
			/** Of a record */
			recordBytes: 8 * KIB,
		},
		/**
		 * The server's thread that one process may take: how much comes back in a second, and what each thing it
		 * does costs, in microseconds, measured with the real PostgreSQL and Valkey. One that owes is not read from
		 * until it does not, and is not ended; an estimate that is off only moves the share it gets
		 */
		wallet: {
			/** 15% of the thread; at most one second's worth is saved */
			threadUsPerSecond: 150_000,
			/** Of reading one frame */
			frameUs: 2,
			/** A call that reads the settings (`config.*`): about 40 to 50 */
			lightCallUs: 50,
			/** Any other call, and a line of log: kv, index and policies take 65 to 165 */
			callUs: 150,
			/**
			 * A call that asks the database or sends an event (`events.*`, `users.*`, `userSettings.*`,
			 * `moderation.*`): 250 to 1,100, and 2,500 for an event of 60 KiB (the server takes its own event in again).
			 * A request to the outside (`httpOut.send`) is two of these
			 */
			heavyCallUs: 1200,
			/** Of each item of a list that is an argument or the answer, and of each value of a JSON text a call carries */
			itemUs: 2,
			/**
			 * Of each user an answer of `users.*` has, beside what the items take: read from the database (about 17 with the
			 * rest, for 1,024 different ids) or also packed (`users.getLite`, about 42). An id that is out of the scope is
			 * only asked of Valkey, which `itemUs` covers
			 */
			foundUserUs: 15,
			packedUserUs: 35,
			/** Of each KiB received, each KiB answered and each KiB an event carries: 3 (one long string) to 13 (many short ones) */
			kiBUs: 13,
		},
		/** What the server takes from the executor, which it does not trust. Over any of these the process is ended */
		receive: {
			/** Frames about calls that are over (late answers of a call that was given up) */
			staleFramesPerSecond: 1_000,
			/** Of the standard error: the executor says nothing there while it works */
			stderrBytesPerSecond: 2 * KIB * KIB,
			/** Reads of the channel that end no frame */
			fragmentsPerSecond: 4_000,
			jsonDepth: 32,
			jsonValues: 270_000,
			/** Of one host call */
			arguments: 16,
			/** Of the reason a failure carries */
			errorChars: 4 * KIB,
			/** Of the name a failure or a refused import carries */
			nameChars: 128,
			/** Of the standard error, what a reason quotes */
			reasonChars: 1_000,
			/** Kept of the standard error, which is read to its end */
			stderrBytes: 8 * KIB,
			/** At least these, whatever the number of instances (see `pendingLimits`) */
			pendingHostCalls: 32,
			pendingWriteBytes: 32 * KIB * KIB,
			/** Beside one largest frame for each instance, what may be written and not yet taken */
			pendingWriteSlackBytes: 4 * KIB * KIB,
		},
		/** The life of the process of one plugin */
		supervision: {
			readyMs: 60_000,
			pingEveryMs: 1_000,
			pingTimeoutMs: 3_000,
			/** Before it is started again after a failure; the last one is used from then on */
			backoffMs: [100, 400, 1_600],
			/** This many failures within the window, or this many without a successful call in between, and it is given up */
			failures: 3,
			failureWindowMs: 60_000,
			failuresWithoutSuccess: 5,
			/**
			 * Before it is tried again when the machine, not the plugin, is to blame: the first pause, doubled with each try
			 * in a row up to the largest. Not counted
			 */
			environmentFirstPauseMs: 1_000,
			environmentPauseMs: 30_000,
			/** For what `init` is given (read from the database); one that does not come is the machine's */
			contextMs: 10_000,
			/**
			 * Of the clock for one `create` and one `init`, the time in which the process was not read from included.
			 * `elapsedMs` leaves that time out; one that ends here instead is not counted
			 */
			createWholeMs: 120_000,
			initWholeMs: 60_000,
			/** `create` that was not answered this often by one process ends it */
			createTimeouts: 2,
			/** How often the code that a running process uses is marked as used */
			markUsedMs: 24 * 60 * 60 * 1000,
			/** This many counted failures within `dayMs`, and it is given up: one that answers but always fails later */
			failuresPerDay: 20,
			dayMs: 24 * 60 * 60 * 1000,
		},
	},
} as const;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

//#region Executor

/** What may wait for the executor or be waiting from it, by the number of its instances */
export function pendingLimits(instances: number): { hostCalls: number; writeBytes: number } {
	const { receive, process: limit } = BUDGET.runner;
	return {
		hostCalls: Math.max(receive.pendingHostCalls, instances),
		writeBytes: Math.max(receive.pendingWriteBytes, instances * limit.frameKiB * KIB + receive.pendingWriteSlackBytes),
	};
}

export type InstanceCount = { ok: true; instances: number } | { ok: false; problem: string };

/**
 * How many instances one plugin's process may hold: the largest n with n × `instanceMiB` + what the process takes
 * itself not above `processMiB`. A value out of range is refused, never rounded into it.
 */
export function instanceCount(instanceMiB: number, processMiB: number): InstanceCount {
	const { instance, process: limit } = BUDGET.runner;
	if (!Number.isInteger(instanceMiB) || instanceMiB < instance.minMemoryMiB || instanceMiB > instance.memoryMiB) {
		return { ok: false, problem: `an instance takes ${instance.minMemoryMiB} to ${instance.memoryMiB} MiB, not ${instanceMiB}` };
	}
	if (!Number.isInteger(processMiB) || processMiB > limit.dataMiB) {
		return { ok: false, problem: `the process of a plugin takes at most ${limit.dataMiB} MiB, not ${processMiB}` };
	}
	const instances = Math.floor((processMiB - limit.baseMiB) / instanceMiB);
	if (instances >= 1) return { ok: true, instances };
	return { ok: false, problem: `no instance of ${instanceMiB} MiB fits a process of ${processMiB} MiB, which takes ${limit.baseMiB} MiB itself` };
}

/** The limit arguments of `plugin-sidecar serve`: every one it requires except `--fd`, `--code-fd` and `--code-sha256` */
export function sidecarLimitArguments(
	instanceMiB: number = BUDGET.runner.instance.memoryMiB,
	processMiB: number = BUDGET.runner.process.dataMiB,
): { ok: true; args: string[] } | { ok: false; problem: string } {
	const count = instanceCount(instanceMiB, processMiB);
	if (!count.ok) return count;
	const { process: limit, instance, call } = BUDGET.runner;
	const values = {
		'--threads': limit.threads,
		'--tick-ms': limit.tickMs,
		'--instances': count.instances,
		'--max-memory-mib': instanceMiB,
		'--run-limit-ms': instance.runMs,
		'--memory-limit-mib': processMiB,
		'--load-limit-mib': limit.loadDataMiB,
		'--max-frame-kib': limit.frameKiB,
		'--host-copy-kib': instance.hostCopyKiB,
		'--max-handles': instance.handles,
		'--table-elements': instance.tableElements,
		'--max-random-bytes': instance.randomBytes,
		'--max-log-lines': instance.logLines,
		'--max-log-text-bytes': instance.logTextBytes,
		'--max-request-sent-kib': call.sentKiB,
		'--max-request-reply-kib': call.replyKiB,
	};
	return { ok: true, args: Object.entries(values).flatMap(([name, value]) => [name, String(value)]) };
}

/**
 * The limit arguments of `plugin-sidecar compile`: every one it requires except `--fd`, `--component-fd`,
 * `--output-fd` and `--lock-fd`. Half of `cores` compile, at least one, and the server keeps the rest.
 */
export function sidecarCompileArguments(cores: number): string[] {
	return ['--compile-threads', String(Math.max(1, Math.floor(cores / 2))), '--load-limit-mib', String(BUDGET.runner.process.loadDataMiB)];
}

//#endregion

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
