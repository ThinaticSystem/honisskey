/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

export const packedMetaLiteSchema = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		maintainerName: {
			type: 'string',
			optional: false, nullable: true,
		},
		maintainerEmail: {
			type: 'string',
			optional: false, nullable: true,
		},
		version: {
			type: 'string',
			optional: false, nullable: false,
		},
		providesTarball: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		name: {
			type: 'string',
			optional: false, nullable: true,
		},
		shortName: {
			type: 'string',
			optional: false, nullable: true,
		},
		uri: {
			type: 'string',
			optional: false, nullable: false,
			format: 'url',
			example: 'https://misskey.example.com',
		},
		description: {
			type: 'string',
			optional: false, nullable: true,
		},
		langs: {
			type: 'array',
			optional: false, nullable: false,
			items: {
				type: 'string',
				optional: false, nullable: false,
			},
		},
		tosUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		repositoryUrl: {
			type: 'string',
			optional: false, nullable: true,
			default: 'https://github.com/misskey-dev/misskey',
		},
		feedbackUrl: {
			type: 'string',
			optional: false, nullable: true,
			default: 'https://github.com/misskey-dev/misskey/issues/new',
		},
		defaultDarkTheme: {
			type: 'string',
			optional: false, nullable: true,
		},
		defaultLightTheme: {
			type: 'string',
			optional: false, nullable: true,
		},
		clientOptions: {
			ref: 'MetaClientOptions',
		},
		disableRegistration: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		emailRequiredForSignup: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		enableHcaptcha: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		hcaptchaSiteKey: {
			type: 'string',
			optional: false, nullable: true,
		},
		enableMcaptcha: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		mcaptchaSiteKey: {
			type: 'string',
			optional: false, nullable: true,
		},
		mcaptchaInstanceUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		enableRecaptcha: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		recaptchaSiteKey: {
			type: 'string',
			optional: false, nullable: true,
		},
		enableTurnstile: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		turnstileSiteKey: {
			type: 'string',
			optional: false, nullable: true,
		},
		enableTestcaptcha: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		googleAnalyticsMeasurementId: {
			type: 'string',
			optional: false, nullable: true,
		},
		swPublickey: {
			type: 'string',
			optional: false, nullable: true,
		},
		mascotImageUrl: {
			type: 'string',
			optional: false, nullable: false,
			default: '/assets/ai.png',
		},
		bannerUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		serverErrorImageUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		infoImageUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		notFoundImageUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		iconUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		maxNoteTextLength: {
			type: 'number',
			optional: false, nullable: false,
		},
		ads: {
			type: 'array',
			optional: false, nullable: false,
			items: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					id: {
						type: 'string',
						optional: false, nullable: false,
						format: 'id',
						example: 'xxxxxxxxxx',
					},
					url: {
						type: 'string',
						optional: false, nullable: false,
						format: 'url',
					},
					place: {
						type: 'string',
						optional: false, nullable: false,
					},
					ratio: {
						type: 'number',
						optional: false, nullable: false,
					},
					imageUrl: {
						type: 'string',
						optional: false, nullable: false,
						format: 'url',
					},
					dayOfWeek: {
						type: 'integer',
						optional: false, nullable: false,
					},
					isSensitive: {
						type: 'boolean',
						optional: true, nullable: false,
					},
				},
			},
		},
		notesPerOneAd: {
			type: 'number',
			optional: false, nullable: false,
			default: 0,
		},
		enableEmail: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		enableServiceWorker: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		translatorAvailable: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		sentryForFrontend: {
			type: 'object',
			optional: false, nullable: true,
			properties: {
				options: {
					type: 'object',
					optional: false, nullable: false,
					properties: {
						dsn: {
							type: 'string',
							optional: false, nullable: false,
						},
					},
					additionalProperties: true,
				},
				vueIntegration: {
					type: 'object',
					optional: true, nullable: true,
					additionalProperties: true,
				},
				browserTracingIntegration: {
					type: 'object',
					optional: true, nullable: true,
					additionalProperties: true,
				},
				replayIntegration: {
					type: 'object',
					optional: true, nullable: true,
					additionalProperties: true,
				},
			},
		},
		mediaProxy: {
			type: 'string',
			optional: false, nullable: false,
		},
		enableUrlPreview: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		backgroundImageUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		impressumUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		logoImageUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		privacyPolicyUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		inquiryUrl: {
			type: 'string',
			optional: false, nullable: true,
		},
		serverRules: {
			type: 'array',
			optional: false, nullable: false,
			items: {
				type: 'string',
			},
		},
		themeColor: {
			type: 'string',
			optional: false, nullable: true,
		},
		policies: {
			type: 'object',
			optional: false, nullable: false,
			ref: 'RolePolicies',
		},
		noteSearchableScope: {
			type: 'string',
			enum: ['local', 'global'],
			optional: false, nullable: false,
			default: 'local',
		},
		maxFileSize: {
			type: 'number',
			optional: false, nullable: false,
		},
		federation: {
			type: 'string',
			enum: ['all', 'specified', 'none'],
			optional: false, nullable: false,
		},
	},
} as const;

export const packedMetaDetailedOnlySchema = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		plugins: {
			type: 'array',
			optional: true, nullable: false,
			description: 'The ids of the plugins that can be used now. Left out when no plugin is installed',
			items: { type: 'string', optional: false, nullable: false },
		},
		pluginClients: {
			type: 'array',
			optional: true, nullable: false,
			description: 'The approved plugins that have a screen. Left out when there is none',
			items: {
				type: 'object',
				optional: false, nullable: false,
				properties: {
					id: { type: 'string', optional: false, nullable: false },
					version: { type: 'string', optional: false, nullable: false },
					digest: { type: 'string', optional: false, nullable: false },
					state: { type: 'string', optional: false, nullable: false, enum: ['on', 'off'] },
					icon: { type: 'string', optional: false, nullable: true },
					apiVersion: { type: 'integer', optional: false, nullable: false },
					entry: { type: 'string', optional: false, nullable: false },
					load: {
						type: 'object', optional: true, nullable: false,
						description: 'When to load the code. Left out, and each of the two, means `start`',
						properties: {
							signedIn: { type: 'string', optional: true, nullable: false, enum: ['start', 'shown', 'opened'] },
							signedOut: { type: 'string', optional: true, nullable: false, enum: ['start', 'shown', 'opened', 'never'] },
						},
					},
					pages: {
						type: 'array', optional: false, nullable: false,
						items: {
							type: 'object', optional: false, nullable: false,
							properties: {
								path: { type: 'string', optional: false, nullable: false },
								replace: { type: 'boolean', optional: true, nullable: false },
								as: { type: 'string', optional: true, nullable: false, description: 'The path to open the page at. Only for a page with alternatives: without it, `path`' },
								title: { type: 'string', optional: true, nullable: false, description: 'A key of `_manifest.names`. Only for a page with titles' },
								navigation: {
									type: 'object', optional: true, nullable: false,
									description: 'The page has an item in the navigation bar, to be shown before the code is loaded',
									properties: {
										before: { type: 'string', optional: true, nullable: false, description: 'The key of the item of the client it wants to stand before' },
										policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false }, description: 'Only for who has one of these policies of the plugin' },
									},
								},
							},
						},
					},
					widgets: {
						type: 'array', optional: true, nullable: false,
						description: 'Left out for a plugin that declares none',
						items: {
							type: 'object', optional: false, nullable: false,
							properties: {
								name: { type: 'string', optional: false, nullable: false },
								title: { type: 'string', optional: true, nullable: false, description: 'A key of `_manifest.names`. Only for a widget with titles' },
								page: { type: 'string', optional: true, nullable: false, description: 'The `path` of the page the widget leads to' },
								policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false }, description: 'Only for who has one of these policies of the plugin' },
							},
						},
					},
					timelineButton: {
						type: 'object', optional: true, nullable: false,
						description: 'A button in the header of the timeline, to be shown before the code is loaded. Left out for a plugin that declares none',
						properties: {
							policies: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false }, description: 'Only for who has one of these policies of the plugin' },
						},
					},
					uses: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
					coreApi: { type: 'array', optional: false, nullable: false, items: { type: 'string', optional: false, nullable: false } },
					achievements: {
						type: 'array', optional: true, nullable: false,
						items: {
							type: 'object', optional: false, nullable: false,
							properties: {
								name: { type: 'string', optional: false, nullable: false },
								image: { type: 'string', optional: false, nullable: false },
								background: { type: 'array', optional: true, nullable: false, items: { type: 'string', optional: false, nullable: false } },
								frame: { type: 'string', optional: false, nullable: false, enum: ['bronze', 'silver', 'gold', 'platinum'] },
							},
						},
					},
					order: { type: 'integer', optional: true, nullable: false, description: 'Where an admin put the plugin among those with navigation items or a timeline button, from 0. Left out until they are put in order' },
				},
			},
		},
		features: {
			type: 'object',
			optional: true, nullable: false,
			properties: {
				registration: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				emailRequiredForSignup: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				localTimeline: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				globalTimeline: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				hcaptcha: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				turnstile: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				recaptcha: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				objectStorage: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				serviceWorker: {
					type: 'boolean',
					optional: false, nullable: false,
				},
				miauth: {
					type: 'boolean',
					optional: true, nullable: false,
					default: true,
				},
			},
		},
		proxyAccountName: {
			type: 'string',
			optional: false, nullable: true,
		},
		requireSetup: {
			type: 'boolean',
			optional: false, nullable: false,
			example: false,
		},
		cacheRemoteFiles: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		cacheRemoteSensitiveFiles: {
			type: 'boolean',
			optional: false, nullable: false,
		},
	},
} as const;

export const packedMetaDetailedSchema = {
	type: 'object',
	allOf: [
		{
			type: 'object',
			ref: 'MetaLite',
		},
		{
			type: 'object',
			ref: 'MetaDetailedOnly',
		},
	],
} as const;

export const packedMetaClientOptionsSchema = {
	type: 'object',
	optional: false, nullable: false,
	properties: {
		entrancePageStyle: {
			type: 'string',
			enum: ['classic', 'simple'],
			optional: false, nullable: false,
		},
		showTimelineForVisitor: {
			type: 'boolean',
			optional: false, nullable: false,
		},
		showActivitiesForVisitor: {
			type: 'boolean',
			optional: false, nullable: false,
		},
	},
} as const;
