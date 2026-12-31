/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

import { cleanup, fireEvent, render, waitFor } from '@testing-library/vue';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { ref } from 'vue';
import MkFolder from '@/components/MkFolder.vue';
import MkInput from '@/components/MkInput.vue';
import MkRadios from '@/components/MkRadios.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { components } from '@/components/index.js';
import { directives } from '@/directives/index.js';
import { themeManager } from '@/theme.js';

function draw(template: string, data: Record<string, unknown> = {}) {
	return render({ setup: () => data, template }, {
		global: { components: { ...components, MkFolder, MkInput, MkRadios, MkSwitch }, directives } as object,
	});
}

afterEach(cleanup);

describe('what a screen reader is told of the parts of a form', () => {
	test('MkSwitch: its label, and whether it is on', async () => {
		const { getByRole } = draw('<MkSwitch v-model="on"><template #label>Dark mode</template></MkSwitch>', { on: ref(true) });
		const input = getByRole('checkbox', { name: 'Dark mode' });
		expect(input).toHaveProperty('checked', true);

		await fireEvent.click(input);
		expect(input).toHaveProperty('checked', false);
	});

	test('MkInput: its label', () => {
		const { getByRole } = draw('<MkInput v-model="name"><template #label>Name</template></MkInput>', { name: ref('alice') });
		// It has a list of suggestions
		expect(getByRole('combobox', { name: 'Name' })).toHaveProperty('value', 'alice');
	});

	test('MkRadios: the label of the group and of each option, and which one is chosen', async () => {
		const options = [{ value: 'a', label: 'Small' }, { value: 'b', label: 'Large' }];
		const { getByRole } = draw('<MkRadios v-model="size" :options="options"><template #label>Size</template></MkRadios>', { size: ref('a'), options });
		expect(getByRole('radiogroup', { name: 'Size' })).toBeTruthy();
		expect(getByRole('radio', { name: 'Small' })).toHaveProperty('checked', true);

		await fireEvent.click(getByRole('radio', { name: 'Large' }));
		expect(getByRole('radio', { name: 'Small' })).toHaveProperty('checked', false);
		expect(getByRole('radio', { name: 'Large' })).toHaveProperty('checked', true);
	});

	test('MkFolder: the button that opens it says whether it is open', async () => {
		vi.spyOn(themeManager, 'currentCompiledTheme', 'get').mockReturnValue({ panel: '#fff' });
		const { getByRole } = draw('<MkFolder><template #label>Details</template>Text</MkFolder>');
		const button = getByRole('button', { name: 'Details' });
		expect(button.getAttribute('aria-expanded')).toBe('false');

		await fireEvent.click(button);
		await waitFor(() => expect(button.getAttribute('aria-expanded')).toBe('true'));
	});
});
