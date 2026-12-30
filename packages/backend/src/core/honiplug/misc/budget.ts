/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// How much of a plugin the server's thread works on. Checking, compiling, parsing and serialising take time
// in proportion to sizes that a plugin chooses, and nothing else runs meanwhile. So every such size is bounded
// here, and measured by the functions of misc/measure.ts.
//
// The numbers aim at one check taking at most 50ms and one plugin's schemas compiling in at most 100ms on the
// two cores of a small server.
//
// Numbers that are not here, each kept beside the one thing it is about:
//
//   runtime/plugin-worker.ts  what a worker passes on, counted in its own thread: a wall before the ones here. The worker is
//   runtime/wasi-imports.ts   built apart from the server and does not share this table
//   runtime/                  how long a call may take, how many calls an instance serves, its heap and its tables
//   HoniPlugService.ts        what the environment of the server can set (`HONIPLUG_*`): the memory, the time to start
//   manifest/shape.ts         what a single field of a manifest may hold
//   calls/data.ts             how long the mark of a deletion stays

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
	 * `bytes` is counted in Valkey (calls/scored-index.ts), so that nothing over it ever reaches the server.
	 */
	indexRange: { bytes: KIB * KIB, chars: KIB * KIB, values: 10_001, depth: 2, arrayItems: 10_000 },

	/** A plugin's screen (`client/`), read and hashed once when the server starts (manifest/files.ts) */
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
	 * Words built for browsers and kept by each server process, all plugins together (HoniPlugAssetServerService):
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
	 * revocation is held back (`marginMs`). Every process of a server goes by the same values. See runtime/permit.ts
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

	/** Core events on their way to a plugin (background/events.ts) */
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

	/** Of running a component. The numbers of one instance and of one call are in `runtime/`, as said above */
	runner: {
		call: {
			/** How long a request waits while the instances are tried again */
			prepareWaitMs: 5_000,
			/**
			 * How long a request waits for a free instance before it is answered as busy. Far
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
			 * in a row up to the largest. Not counted. A core event that did not start waits the same way (background/events.ts)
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
