<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkFolder :data-plugin="plugin.id" :data-state="plugin.state" :defaultOpen="needsReview">
	<template #icon><i :class="iconClass(plugin.id, plugin.manifest?.icon, assetUrlOf(plugin))"></i></template>
	<template #label>{{ title }}</template>
	<template #caption>{{ [plugin.id, plugin.manifest?.version].filter(x => x != null).join(' ') }}</template>
	<template #suffix>
		<span :style="isWrong ? { color: 'var(--MI_THEME-error)' } : undefined"><i v-if="isWrong" class="ti ti-alert-triangle"></i> {{ i18n.ts._honiplug._state[plugin.state] }}</span>
	</template>

	<div class="_gaps">
		<div v-if="description != null">{{ description }}</div>
		<MkInfo v-if="plugin.reason != null" warn>{{ plugin.reason }}</MkInfo>
		<MkInfo v-if="plugin.state === 'changed'" warn>{{ i18n.ts._honiplug.changedNote }}</MkInfo>
		<MkInfo v-if="plugin.state === 'missing'">{{ i18n.ts._honiplug.missingNote }}</MkInfo>

		<template v-if="plugin.manifest != null">
			<MkFolder :key="String(needsReview)" :defaultOpen="needsReview">
				<template #label>{{ i18n.ts._honiplug.review }}</template>
				<div class="_gaps_s">
					<MkInfo v-if="plugin.manifest.client != null" warn>{{ i18n.ts._honiplug.screenCodeNote }}</MkInfo>
					<MkKeyValue v-for="{ label, lines } in reviewOf(plugin)" :key="label">
						<template #key>{{ label }}</template>
						<template #value><div v-for="line in lines" :key="line" :class="$style.line">{{ line }}</div></template>
					</MkKeyValue>
					<details>
						<summary>manifest.json</summary>
						<pre :class="$style.line">{{ JSON.stringify(plugin.manifest, null, 2) }}</pre>
					</details>
				</div>
			</MkFolder>

			<MkFolder v-if="Object.keys(form).length > 0">
				<template #label>{{ i18n.ts.settings }}</template>
				<template #footer>
					<MkButton rounded primary @click="saveConfig"><i class="ti ti-check"></i> {{ i18n.ts.save }}</MkButton>
				</template>
				<div class="_gaps">
					<MkInfo v-if="configError != null" warn>{{ configError }}</MkInfo>
					<MkForm v-model="values" :form="form"/>
				</div>
			</MkFolder>
		</template>

		<div class="_buttons">
			<template v-if="plugin.manifest != null">
				<MkButton v-if="needsReview" primary @click="update({ approvedDigest: plugin.digest, enabled: true })">{{ i18n.ts._honiplug.approve }}</MkButton>
				<MkButton v-else-if="!plugin.enabled" primary @click="update({ enabled: true })">{{ i18n.ts.enable }}</MkButton>
				<MkButton v-if="plugin.enabled" @click="update({ enabled: false })">{{ i18n.ts._honiplug.disable }}</MkButton>
				<MkButton v-if="plugin.state !== 'unapproved'" danger @click="revoke">{{ i18n.ts._honiplug.revoke }}</MkButton>
			</template>
			<!-- What is on would write again at once -->
			<MkButton v-if="!plugin.enabled || plugin.state === 'missing'" danger @click="deleteData">{{ i18n.ts._honiplug.deleteData }}</MkButton>
		</div>
	</div>
</MkFolder>
</template>

<script lang="ts" setup>
import { computed, ref, watch } from 'vue';
import type * as Misskey from 'misskey-js';
import { configOf, formOf, valuesOf } from './honiplug.config.js';
import { reviewOf } from './honiplug.review.js';
import { titleOf, wordOf } from './honiplug.words.js';
import { iconClass } from '@/honiplug/icons.js';
import { assetUrl } from '@/honiplug/plugins.js';
import MkButton from '@/components/MkButton.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkForm from '@/components/MkForm.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkKeyValue from '@/components/MkKeyValue.vue';
import { i18n } from '@/i18n.js';
import * as os from '@/os.js';

const props = defineProps<{
	plugin: Misskey.entities.HoniPlugForAdmin;
}>();

/** The server sends files only of what is approved and on */
function assetUrlOf({ id, digest, enabled, state }: Misskey.entities.HoniPlugForAdmin) {
	return digest == null || !enabled || state === 'changed' ? null : (name: string) => assetUrl({ id, digest }, name);
}

const emit = defineEmits<{
	(ev: 'changed'): void;
}>();

const DIGEST_MISMATCH = '8d1c4b52-3e9a-4f6b-a0d7-52e1c9b83f14';

const title = computed(() => titleOf(props.plugin));
const description = computed(() => wordOf(props.plugin, 'description'));
const needsReview = computed(() => props.plugin.state === 'unapproved' || props.plugin.state === 'changed');
const isWrong = computed(() => ['changed', 'unconfigured', 'failed', 'invalid'].includes(props.plugin.state));

const form = computed(() => formOf(props.plugin));
const values = ref<Record<string, any>>({});
const configError = ref<string | null>(null);
watch(() => JSON.stringify(props.plugin.config), () => { values.value = valuesOf(props.plugin); }, { immediate: true });

async function update(changes: Omit<Misskey.entities.AdminHoniplugUpdateRequest, 'id'>): Promise<void> {
	try {
		await os.apiWithDialog('admin/honiplug/update', { id: props.plugin.id, ...changes }, undefined, {
			[DIGEST_MISMATCH]: { text: i18n.ts._honiplug.digestMismatch },
		});
	} finally {
		// Also when it was refused, as then something else is there than what was shown
		emit('changed');
	}
}

async function saveConfig(): Promise<void> {
	const read = configOf(props.plugin, values.value);
	configError.value = read.error;
	if (read.error != null) return;

	await update({ config: read.config }).catch(err => { configError.value = err.info?.reason ?? null; });
}

async function revoke(): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx._honiplug.revokeConfirm({ name: title.value }) });
	if (!canceled) await update({ approvedDigest: null });
}

async function deleteData(): Promise<void> {
	const { canceled } = await os.confirm({ type: 'warning', text: i18n.tsx._honiplug.deleteDataConfirm({ name: title.value }) });
	if (canceled) return;
	await os.apiWithDialog('admin/honiplug/delete-data', { id: props.plugin.id });
	emit('changed');
}
</script>

<style lang="scss" module>
.line {
	white-space: pre-wrap;
	overflow-wrap: anywhere;
}
</style>
