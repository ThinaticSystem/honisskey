/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/vue';
import { app, check, operation, present, refuse, refusalKind, state, weight } from 'msie';
import { choice, entity, fields, id, ref } from 'msie/schema/zod.js';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { effectScope } from 'vue';
import { z } from 'zod';
import { useSurface } from './use-surface.js';
import PartsView from '../places/PartsView.vue';
import SurfaceForm from './SurfaceForm.vue';
import { icon, immediate } from './vocabulary.js';
import type { Host } from '../plugin.js';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';

/** A kitchen with a timer, lamps and a plate that can be broken */
const kitchen = app('kitchen', () => {
	const timer = { minutes: 5, sound: 'bell', loud: false };
	const lit = new Set<string>();
	let tries = 0;

	const lamp = entity('lamp', fields({ lampId: id('ID'), name: z.string().meta({ title: 'Lamp' }), on: z.boolean().meta({ title: 'On' }) }).meta({ title: 'Lamp' }));

	const current = state('current', z.string(), { read: () => `${timer.minutes} ${timer.sound} ${timer.loud}` });
	const lamps = state('lamps', z.array(lamp), {
		read: async () => ['a', 'b'].map(lampId => ({ lampId, name: `Lamp ${lampId}`, on: lit.has(lampId) })),
	});

	const set = operation('set', {
		input: fields({
			minutes: z.number().int().min(1).meta({ title: 'Minutes', default: 5 }),
			sound: choice('Sound', { bell: 'Bell', bird: 'Bird' }),
			loud: z.boolean().meta({ title: 'Loud' }),
		}),
		changes: [current],
		run: input => { Object.assign(timer, input); },
	});
	const turning = (name: string, on: boolean) => operation(name, {
		input: fields({ lamp: ref(lamp, 'Lamp', z.object({ on: z.literal(!on) })) }),
		changes: [lamps],
		ensures: { lamp: z.object({ on: z.literal(on) }) },
		run: input => {
			const { lampId } = (input as { lamp: { lampId: string; }; }).lamp;
			if (on) lit.add(lampId);
			else lit.delete(lampId);
		},
	});
	const turnOn = turning('turnOn', true);
	const turnOff = turning('turnOff', false);

	const whisper = operation('whisper', {
		input: fields({ loud: z.boolean().meta({ title: 'Loud' }) }),
		changes: [current],
		run: input => { Object.assign(timer, input); },
	});
	const clean = operation('clean', { confirm: 'Clean everything?', changes: [current], run: () => { timer.minutes = 0; } });
	const order = operation('order', {
		changes: [current],
		run: () => {
			if (tries++ === 0) throw refuse(refusalKind.rateLimited, { message: '**Busy** <b>now</b>', code: 'BUSY', retryAfter: 1 });
		},
	});
	const paint = operation('paint', {
		input: fields({ lamp: ref(lamp, 'Lamp', check('It has no colour', () => false)) }),
		changes: [lamps],
		run: () => {},
	});

	present(current, { name: 'Now' });
	present(set, { name: 'Set', weight: weight.primary, done: 'The timer is set' });
	present(lamps, { name: 'Lamps' });
	present(turnOn, { name: 'Turn on', ...icon({ type: 'ti', name: 'bulb' }) });
	present(turnOff, { name: 'Turn off' });
	present(paint, { name: 'Paint' });
	present(clean, { name: 'Clean', weight: weight.danger });
	present(order, { name: 'Order' });
	present(whisper, { name: 'Whisper', ...immediate(true) });
});

function open(component: any = PartsView, props: (surface: ReturnType<typeof useSurface>) => object = () => ({ parts: ['current', 'set', 'lamps', 'clean', 'order'] }), declared: typeof kitchen = kitchen) {
	const host = { id: 'kitchen', user: null, onChange: () => {}, assetUrl: (name: string) => `/of-plugin/${name}`, confirm: vi.fn(async () => true), alert: vi.fn(async () => {}) };
	const scope = effectScope();
	const surface = scope.run(() => useSurface(declared(undefined), host as unknown as Host))!;
	const view = render(component, { props: { surface, ...props(surface) }, global: { components, directives } as any });

	const now = () => within(view.getByRole('region', { name: 'Now' })).getByText(/^\d/).textContent;
	return { host, scope, surface, view, now };
}

afterEach(cleanup);

test('an icon is of the font, an emoji, or a picture of the plugin, and none of them is read', () => {
	const many = app('icons', () => {
		const ring = operation('ring', { changes: [], run: () => {} });
		const sing = operation('sing', { changes: [], run: () => {} });
		const wave = operation('wave', { changes: [], run: () => {} });
		present(ring, { name: 'Ring', ...icon({ type: 'ti', name: 'bell' }) });
		present(sing, { name: 'Sing', ...icon({ type: 'emoji', emoji: '🎵' }) });
		present(wave, { name: 'Wave', ...icon({ type: 'image', src: 'client/assets/hand.svg' }) });
	});
	const { view } = open(PartsView, () => ({ parts: ['ring', 'sing', 'wave'] }), many);

	expect(view.getByRole('button', { name: 'Ring' }).querySelector('i')?.className).toBe('ti ti-bell');
	expect(view.getByRole('button', { name: 'Sing' }).innerHTML).toContain('🎵');
	expect(view.getByRole('button', { name: 'Wave' }).querySelector('img')?.getAttribute('src')).toBe('/of-plugin/client/assets/hand.svg');
	expect(() => icon({ type: 'image', src: 'https://example.com/hand.svg' })).toThrow();
});

describe('for screen readers', () => {
	test('each input has its name and its state', () => {
		const { view } = open();

		expect(view.getByRole('spinbutton', { name: 'Minutes' })).toHaveProperty('value', '5');
		expect(view.getByRole('radiogroup', { name: 'Sound' })).toBeTruthy();
		expect(view.getByRole('radio', { name: 'Bell' })).toHaveProperty('checked', false);
		expect(view.getByRole('checkbox', { name: 'Loud' })).toHaveProperty('checked', false);
	});

	test('what is done is told', async () => {
		const { view } = open();

		await fireEvent.click(view.getByRole('radio', { name: 'Bird' }));
		await fireEvent.click(view.getByRole('button', { name: 'Set' }));
		await waitFor(() => expect(view.getByRole('status').textContent).toBe('The timer is set'));
	});
});

test('fill, get told what is wrong, correct it and run', async () => {
	const { view, now } = open();
	const minutes = view.getByRole('spinbutton', { name: 'Minutes' });

	await fireEvent.click(view.getByRole('radio', { name: 'Bird' }));
	await fireEvent.click(view.getByRole('checkbox', { name: 'Loud' }));
	await fireEvent.update(minutes, '0');
	await fireEvent.click(view.getByRole('button', { name: 'Set' }));
	await view.findByText(/>=1/);
	await waitFor(() => expect(window.document.activeElement).toBe(minutes));
	expect(now()).toBe('5 bell false');

	await fireEvent.update(minutes, '7');
	await fireEvent.click(view.getByRole('button', { name: 'Set' }));
	await waitFor(() => expect(now()).toBe('7 bird true'));
});

test('operations that exclude each other are one button, which keeps the focus', async () => {
	const { view } = open();

	const button = (await view.findAllByRole('button', { name: 'Turn on' }))[0];
	expect(view.queryByRole('button', { name: 'Turn off' })).toBeNull();

	button.focus();
	await fireEvent.click(button);
	await waitFor(() => expect(button.textContent?.trim()).toBe('Turn off'));
	expect(window.document.activeElement).toBe(button);
});

test('what cannot be done now says why, and does nothing', async () => {
	const { view, surface } = open();

	const [button] = await view.findAllByRole('button', { name: 'Paint' });
	expect(button.getAttribute('aria-disabled')).toBe('true');
	expect(button.getAttribute('aria-description')).toBe('It has no colour');
	expect(await surface.submit(surface.form('paint', 'a')!)).toBe(false);
});

test('an operation that asks first runs only on yes', async () => {
	const { host, view, now } = open();

	host.confirm.mockResolvedValueOnce(false);
	await fireEvent.click(view.getByRole('button', { name: 'Clean' }));
	await waitFor(() => expect(host.confirm).toHaveBeenCalledWith({ text: 'Clean everything?' }));
	expect(now()).toBe('5 bell false');

	await fireEvent.click(view.getByRole('button', { name: 'Clean' }));
	await waitFor(() => expect(now()).toBe('0 bell false'));
});

test('a failure that can pass offers to try again', async () => {
	const { host, surface } = open();

	expect(await surface.submit(surface.form('order')!)).toBe(true);
	expect(host.confirm).toHaveBeenCalledWith(expect.objectContaining({ text: '**Busy** <b>now</b>' }));
});

test('an immediate form runs at each change and has no button', async () => {
	const { view, now } = open(PartsView, () => ({ parts: ['current', 'whisper'] }));

	expect(view.queryByRole('button', { name: 'Whisper' })).toBeNull();
	await fireEvent.click(view.getByRole('checkbox', { name: 'Loud' }));
	await waitFor(() => expect(now()).toBe('5 bell true'));
});

test('a state is read only when something asks for it', async () => {
	const { surface } = open(SurfaceForm, opened => ({ form: opened.form('set') }));

	expect(surface.tree.value.children.find(child => child.atom === 'lamps')).toMatchObject({ reading: { phase: 'idle' } });
	surface.state('lamps');
	await waitFor(() => expect(surface.thing('lamp', 'b')).toMatchObject({ entity: 'lamp', key: 'b' }));
});
