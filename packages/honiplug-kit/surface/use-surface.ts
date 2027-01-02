/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { computed, onScopeDispose, shallowRef } from 'vue';
import { CONFIRMATION_REQUIRED, holdersOf } from 'msie';
import { requirementsOf } from 'msie/adapter/dom.requirement.js';
import { announce } from './announce.js';
import { readDrafts } from './drafts.js';
import type { ComputedRef } from 'vue';
import type * as Misskey from 'misskey-js';
import type { Definition, Element, ElementError, View } from 'msie/core/app.js';
import type { FormRequirement, StateRequirement, SurfaceRequirement, ThingRequirement } from 'msie/adapter/dom.contract.js';
import type { Host, Screen } from '../plugin.js';
import type { Drafts } from './drafts.js';
import { i18n } from '@/i18n.js';

type Facts = Parameters<typeof requirementsOf>[0];
type FormState = Facts['forms'] extends ReadonlyMap<string, infer T> ? T : never;
type Input = Record<string, unknown>;

export type Surface = {
	/** The id of the plugin */
	plugin: string;

	/** Everything that is declared, as what is to be drawn now */
	tree: ComputedRef<SurfaceRequirement>;

	/** A state, by its name. Asking for it makes it read, and read again when it gets old */
	state: (name: string) => StateRequirement | null;

	/** Whether a state has a value now: `null` is for what is not there for this user, or not now */
	has: (name: string) => boolean;

	/** An operation. `subject` is the id of the thing that it is about */
	form: (name: string, subject?: string) => FormRequirement | null;

	/** A thing in one of the states, by the name of its entity and its id */
	thing: (entity: string, id: string) => ThingRequirement | null;

	/** The user of Misskey that a thing is */
	userOf: (thing: ThingRequirement) => Misskey.entities.UserLite | null;

	/** The URL of a file of the plugin */
	assetUrl: Host['assetUrl'];

	/** Runs an operation: asks first when it is declared so, and tells how it ended. True when it is done */
	submit: (form: FormRequirement, drafts?: Drafts) => Promise<boolean>;
};

/** Opens a declaration, once for all the places of a plugin, so that they share what was read */
export function useSurface(definition: Definition, host: Host, findUser: Screen['findUser'] = () => null): Surface {
	const session = definition.connect({ kind: 'person', client: null, identity: host.user?.id ?? null });
	const forms = new Map<string, FormState>();
	const inputs = new Map<string, Input>();
	const wanted = new Set<string>();
	const reading = new Set<string>();

	const revision = shallowRef(0);
	const redraw = () => { revision.value++; };

	const views = computed(() => {
		void revision.value;
		return session.describe();
	});

	const tree = computed(() => requirementsOf({
		...session,
		appName: definition.name,
		views: views.value,
		zones: null,
		forms,
		inputs,
		isOpen: () => true,
		loaded: (name, input) => {
			const snapshot = session.loaded(name, input);
			const isOld = snapshot.phase === 'idle' || snapshot.stale;
			if (isOld && snapshot.refusal == null && isToRead(name, input as Input)) void read(name, input as Input);
			return snapshot;
		},
	}));

	const found = computed(() => indexOf(tree.value));

	//#region Reading

	function isToRead(name: string, input: Input): boolean {
		const external = externalOf(views.value, name);
		if (external == null) return false;
		// Another shape of a thing, which is read where the thing is drawn
		if (external.of != null) return external.of.field in input;

		const required = (external.input?.required ?? []) as string[];
		return wanted.has(name) && required.every(field => field in input);
	}

	async function read(name: string, input: Input): Promise<void> {
		const key = `${name} ${JSON.stringify(input)}`;
		if (reading.has(key)) return;
		reading.add(key);

		// Not while the tree is being made
		await Promise.resolve();
		await session.load(name, input);
		reading.delete(key);
		redraw();
	}

	function want(names: string[]): void {
		const added = names.filter(name => !wanted.has(name) && externalOf(views.value, name) != null);
		if (added.length === 0) return;
		for (const name of added) wanted.add(name);
		queueMicrotask(redraw);
	}

	//#endregion

	//#region Running

	function put(key: string, state: Partial<FormState>): void {
		forms.set(key, { busy: false, element: null, issues: [], downloadUrl: null, ...state });
		redraw();
	}

	async function submit(form: FormRequirement, drafts: Drafts = {}): Promise<boolean> {
		if (forms.get(form.key)?.busy || !form.run.enabled) return false;

		const { values, issues } = readDrafts(form.fields, drafts);
		if (issues.length > 0) {
			tellIssues(form, issues);
			return false;
		}

		put(form.key, { busy: true });
		const last = await (form.reads == null ? run : load)(form, { ...form.refs, ...values });

		if (last == null) {
			put(form.key, {});
			return false;
		}

		if ('error' in last) {
			const { issues: refused = [] } = last.error;
			if (refused.length > 0 && refused.every(issue => form.fields.some(field => field.key === issue.path[0]))) {
				tellIssues(form, refused);
				return false;
			}

			put(form.key, {});
			return await tellFailure(last.error) && submit(form, drafts);
		}

		put(form.key, { element: last });
		// The words can depend on what the run has changed. The form is gone when its thing is
		const done = last.ensured === false ? null : (found.value.forms.get(form.key) ?? form).done;
		if (done != null) announce(done);
		return true;
	}

	async function run(form: FormRequirement, input: Input, confirmed = false): Promise<Element | null> {
		let last: Element | null = null;
		for await (const element of session.invoke(form.atom, input, { confirmed })) {
			if (!element.last) put(form.key, { busy: true, element });
			last = element;
		}

		if (last != null && 'error' in last && last.error.code === CONFIRMATION_REQUIRED) {
			return await host.confirm({ text: last.error.question ?? '' }) ? run(form, input, true) : null;
		}
		return last;
	}

	async function load(form: FormRequirement, given: Input): Promise<Element> {
		const { input: current, page, toward, bound } = form.reads!;
		const input = { ...current, ...given };
		if (toward === 'anew' && !bound) {
			inputs.set(form.atom, input);
			wanted.add(form.atom);
		}

		const result = await session.load(form.atom, input, page);
		return result.ok ? { last: true, value: null } : { last: true, error: result.error };
	}

	function tellIssues(form: FormRequirement, issues: FormState['issues']): void {
		put(form.key, { issues });
		announce(issues.map(issue => `${form.fields.find(field => field.key === issue.path[0])?.label}: ${issue.message}`).join('\n'));
	}

	/** True when the user wants to try again */
	async function tellFailure(error: ElementError): Promise<boolean> {
		console.warn(`HoniPlug: "${host.id}" could not do it:`, error);
		// What MSIE itself says is in Japanese only
		const isOfPlugin = 'origin' in error || error.code === 'failed';
		const text = isOfPlugin ? error.message : i18n.ts._honiplug.notNow;

		if (error.retryAfter != null) return await host.confirm({ text, okText: i18n.ts.retry });
		await host.alert({ text });
		return false;
	}

	//#endregion

	onScopeDispose(session.subscribe(redraw));
	host.onChange(redraw);
	onScopeDispose(() => {
		for (const view of session.describe()) if (view.type === 'state') session.release(view.name);
	});

	return {
		plugin: host.id,
		tree,
		state: name => {
			want([name]);
			return found.value.states.get(name) ?? null;
		},
		has: name => {
			void tree.value;
			return session.loaded(name, inputs.get(name) ?? {}).value != null;
		},
		form: (name, subject) => found.value.forms.get(subject == null ? name : `${name}:${subject}`) ?? null,
		thing: (entity, id) => {
			want(holdersOf(views.value, entity).map(holder => holder.state));
			return found.value.things.get(`${entity}:${id}`) ?? null;
		},
		userOf: ({ entity, key }) => findUser(entity, key) ?? null,
		assetUrl: host.assetUrl,
		submit,
	};
}

function externalOf(views: View[], name: string) {
	const view = views.find(candidate => candidate.name === name);
	return view?.type === 'state' ? view.external ?? null : null;
}

/** The first of each in the tree. The same operations are on a thing wherever it is */
function indexOf(tree: SurfaceRequirement) {
	const states = new Map<string, StateRequirement>();
	const forms = new Map<string, FormRequirement>();
	const things = new Map<string, ThingRequirement>();

	const visit = (node: unknown): void => {
		if (typeof node !== 'object' || node == null) return;

		if ('type' in node) {
			const requirement = node as StateRequirement | FormRequirement | ThingRequirement;
			if (requirement.type === 'state') putFirst(states, requirement.atom, requirement);
			if (requirement.type === 'form') putFirst(forms, requirement.key, requirement);
			if (requirement.type === 'thing') putFirst(things, `${requirement.entity}:${requirement.key}`, requirement);
		}

		for (const [key, child] of Object.entries(node)) {
			if (key !== 'shape' && key !== 'yields') visit(child);
		}
	};

	visit(tree);
	return { states, forms, things };
}

function putFirst<T>(map: Map<string, T>, key: string, value: T): void {
	if (!map.has(key)) map.set(key, value);
}
