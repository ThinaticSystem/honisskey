<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<XFolder v-for="{ key, label } in policies" :key="key" v-model:policyMeta="meta[key]" :isBaseRole="isBaseRole" :readonly="readonly">
	<template #label>{{ label }}</template>
	<template #valueText>{{ typeof values[key] !== 'boolean' ? values[key] : values[key] ? i18n.ts.yes : i18n.ts.no }}</template>
	<template #default="{ disabled }">
		<MkSwitch v-if="typeof values[key] === 'boolean'" v-model="values[key]" :disabled="disabled">
			<template #label>{{ i18n.ts.enable }}</template>
		</MkSwitch>
		<MkInput v-else v-model="values[key]" type="number" :disabled="disabled"/>
	</template>
</XFolder>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import XFolder from './roles.policy-editor.folder.vue';
import type { PolicyMeta } from './roles.policy-editor.vue';
import MkInput from '@/components/MkInput.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import { parseDeclaredName } from '@/honiplug/names.js';
import { titleOf, wordsOf } from '@/honiplug/words.js';
import { i18n } from '@/i18n.js';

const props = defineProps<{
	isBaseRole: boolean;
	matches: (keywords: string[]) => boolean;
	readonly?: boolean;
}>();

const values = defineModel<any>('values', { required: true });
const meta = defineModel<Record<string, PolicyMeta>>('meta', { required: true });

const policies = computed(() => Object.keys(values.value).flatMap(key => {
	const declared = parseDeclaredName(key);
	if (declared == null) return [];

	const label = `${titleOf(declared.id)}: ${wordsOf(declared.id, 'policies', declared.name) ?? declared.name}`;
	return props.matches([label, key]) ? [{ key, label }] : [];
}));
</script>
