/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import type { Packed } from '@/misc/json-schema.js';

type Aggregate = NonNullable<Packed<'HoniPlugManifest'>['policies']>[string]['aggregate'];

const aggregates = new Map<string, Aggregate>();

/** Adds the role policies of a plugin to `defaults`, which everything that lists policies goes by */
export function addHoniPlugPolicies(defaults: Record<string, any>, { id, policies }: Packed<'HoniPlugManifest'>): void {
	for (const [name, policy] of Object.entries(policies ?? {})) {
		defaults[`${id}:${name}`] = policy.default;
		aggregates.set(`${id}:${name}`, policy.aggregate);
	}
}

export function calcHoniPlugPolicies(calc: (name: any, aggregate: (values: any[]) => any) => any): Record<string, any> {
	return Object.fromEntries([...aggregates].map(([name, aggregate]) => [name, calc(name, values => {
		switch (aggregate) {
			case 'any': return values.some(value => value === true);
			case 'all': return values.every(value => value === true);
			case 'max': return Math.max(...values);
			case 'min': return Math.min(...values);
		}
	})]));
}
