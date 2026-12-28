<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<MkModalWindow
	ref="dialog"
	:width="400"
	:height="450"
	:withOkButton="true"
	:okButtonDisabled="loadingPluginPermissions && wantsPluginPermissions"
	:canClose="false"
	@close="dialog?.close()"
	@closed="emit('closed')"
	@ok="ok()"
>
	<template #header>{{ title || i18n.ts.generateAccessToken }}</template>

	<div class="_spacer" style="--MI_SPACER-min: 20px; --MI_SPACER-max: 28px;">
		<div class="_gaps_m">
			<div v-if="information">
				<MkInfo warn>{{ information }}</MkInfo>
			</div>
			<div>
				<MkInput v-model="name">
					<template #label>{{ i18n.ts.name }}</template>
				</MkInput>
			</div>
			<div><b>{{ i18n.ts.permission }}</b></div>
			<div class="_buttons">
				<MkButton inline @click="disableAll">{{ i18n.ts.disableAll }}</MkButton>
				<MkButton inline @click="enableAll">{{ i18n.ts.enableAll }}</MkButton>
			</div>
			<div class="_gaps_s">
				<MkSwitch v-for="kind in Object.keys(permissionSwitches)" :key="kind" v-model="permissionSwitches[kind as keyof typeof permissionSwitches]">{{ i18n.ts._permissions[kind as keyof typeof permissionSwitches] }}</MkSwitch>
			</div>
			<div v-if="userPluginPermissions.length > 0" class="_gaps_s">
				<div><b>{{ i18n.ts._honiplug.title }}</b></div>
				<MkSwitch v-for="kind in userPluginPermissions" :key="kind" v-model="pluginPermissionSwitches[kind]"><MkPluginPermission :permission="kind" :offered="offeredPluginPermissions"/></MkSwitch>
			</div>
			<div v-if="iAmAdmin" :class="$style.adminPermissions">
				<div :class="$style.adminPermissionsHeader"><b>{{ i18n.ts.adminPermission }}</b></div>
				<div class="_gaps_s">
					<MkSwitch v-for="kind in Object.keys(permissionSwitchesForAdmin)" :key="kind" v-model="permissionSwitchesForAdmin[kind as keyof typeof permissionSwitchesForAdmin]">{{ i18n.ts._permissions[kind as keyof typeof permissionSwitchesForAdmin] }}</MkSwitch>
					<template v-if="adminPluginPermissions.length > 0">
						<div><b>{{ i18n.ts._honiplug.title }}</b></div>
						<MkSwitch v-for="kind in adminPluginPermissions" :key="kind" v-model="pluginPermissionSwitches[kind]"><MkPluginPermission :permission="kind" :offered="offeredPluginPermissions"/></MkSwitch>
					</template>
				</div>
			</div>
		</div>
	</div>
</MkModalWindow>
</template>

<script lang="ts" setup>
import { useTemplateRef, ref, computed, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkInput from './MkInput.vue';
import MkSwitch from './MkSwitch.vue';
import MkButton from './MkButton.vue';
import MkInfo from './MkInfo.vue';
import MkModalWindow from '@/components/MkModalWindow.vue';
import MkPluginPermission from '@/components/MkPluginPermission.vue';
import { isPluginPermission, usePluginPermissions } from '@/utility/plugin-permissions.js';
import { i18n } from '@/i18n.js';
import { iAmAdmin } from '@/i.js';

const props = withDefaults(defineProps<{
	title?: string | null;
	information?: string | null;
	initialName?: string | null;
	initialPermissions?: (typeof Misskey.permissions)[number][] | null;
}>(), {
	title: null,
	information: null,
	initialName: null,
	initialPermissions: null,
});

const emit = defineEmits<{
	(ev: 'closed'): void;
	(ev: 'done', result: { name: string | null, permissions: string[] }): void;
}>();

const defaultPermissions = Misskey.permissions.filter(p => !p.startsWith('read:admin') && !p.startsWith('write:admin'));
const adminPermissions = Misskey.permissions.filter(p => p.startsWith('read:admin') || p.startsWith('write:admin'));

const dialog = useTemplateRef('dialog');
const name = ref(props.initialName);
const permissionSwitches = ref({} as Record<(typeof Misskey.permissions)[number], boolean>);
const permissionSwitchesForAdmin = ref({} as Record<(typeof Misskey.permissions)[number], boolean>);

// Those of server plugins come from the server: only the ones it can give now are listed
const initialPermissions: readonly string[] | null = props.initialPermissions;
const wantsPluginPermissions = initialPermissions?.some(isPluginPermission) ?? false;
const { offered: offeredPluginPermissions, loading: loadingPluginPermissions } = usePluginPermissions(true);
const pluginPermissionSwitches = ref<Record<string, boolean>>({});
const shownPluginPermissions = computed(() => offeredPluginPermissions.value
	.map(x => x.permission)
	.filter(p => (initialPermissions?.includes(p) ?? true) && (iAmAdmin || !p.startsWith('write:admin:'))));
// The administrator's ones are shown in the frame of the administrator's permissions of core
const userPluginPermissions = computed(() => shownPluginPermissions.value.filter(p => !p.startsWith('write:admin:')));
const adminPluginPermissions = computed(() => shownPluginPermissions.value.filter(p => p.startsWith('write:admin:')));

watch(shownPluginPermissions, shown => {
	for (const kind of shown) {
		pluginPermissionSwitches.value[kind] = initialPermissions != null;
	}
});

if (props.initialPermissions) {
	for (const kind of props.initialPermissions) {
		if (!isPluginPermission(kind)) permissionSwitches.value[kind] = true;
	}
} else {
	for (const kind of defaultPermissions) {
		permissionSwitches.value[kind] = false;
	}

	if (iAmAdmin) {
		for (const kind of adminPermissions) {
			permissionSwitchesForAdmin.value[kind] = false;
		}
	}
}

function ok(): void {
	emit('done', {
		name: name.value,
		permissions: [
			...Object.keys(permissionSwitches.value).filter(p => permissionSwitches.value[p as (typeof Misskey.permissions)[number]]),
			...(iAmAdmin ? Object.keys(permissionSwitchesForAdmin.value).filter(p => permissionSwitchesForAdmin.value[p as (typeof Misskey.permissions)[number]]) : []),
			...shownPluginPermissions.value.filter(p => pluginPermissionSwitches.value[p]),
		],
	});
	dialog.value?.close();
}

function setAllPluginPermissions(value: boolean): void {
	for (const kind of shownPluginPermissions.value) {
		pluginPermissionSwitches.value[kind] = value;
	}
}

function disableAll(): void {
	setAllPluginPermissions(false);
	for (const p in permissionSwitches.value) {
		permissionSwitches.value[p as (typeof Misskey.permissions)[number]] = false;
	}
	if (iAmAdmin) {
		for (const p in permissionSwitchesForAdmin.value) {
			permissionSwitchesForAdmin.value[p as (typeof Misskey.permissions)[number]] = false;
		}
	}
}

function enableAll(): void {
	setAllPluginPermissions(true);
	for (const p in permissionSwitches.value) {
		permissionSwitches.value[p as (typeof Misskey.permissions)[number]] = true;
	}
	if (iAmAdmin) {
		for (const p in permissionSwitchesForAdmin.value) {
			permissionSwitchesForAdmin.value[p as (typeof Misskey.permissions)[number]] = true;
		}
	}
}
</script>

<style module lang="scss">
.adminPermissions {
	margin: 8px -6px 0;
	padding: 24px 6px 6px;
	border: 2px solid var(--MI_THEME-error);
	border-radius: calc(var(--MI-radius) / 2);
}

.adminPermissionsHeader {
	margin: -34px 0 6px 12px;
	padding: 0 4px;
	width: fit-content;
	color: var(--MI_THEME-error);
	background: var(--MI_THEME-panel);
}
</style>
