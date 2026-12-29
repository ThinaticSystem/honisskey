<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<section>
	<div v-if="permissions.length > 0">
		<p>{{ i18n.tsx._auth.permission({ name }) }}</p>
		<ul v-if="corePermissions.length > 0">
			<li v-for="p in corePermissions" :key="p">{{ i18n.ts._permissions[p] ?? p }}</li>
		</ul>
		<template v-if="pluginPermissions.length > 0">
			<div>{{ i18n.ts._honiplug.title }}</div>
			<ul>
				<li v-for="p in pluginPermissions" :key="p"><MkPluginPermission :permission="p" :offered="offeredPluginPermissions"/></li>
			</ul>
		</template>
	</div>
	<div>{{ i18n.tsx._auth.shareAccess({ name: `${name} (${app.id})` }) }}</div>
	<div :class="$style.buttons">
		<MkButton inline @click="cancel">{{ i18n.ts.cancel }}</MkButton>
		<MkButton inline primary :disabled="loadingPluginPermissions" @click="accept">{{ i18n.ts.accept }}</MkButton>
	</div>
</section>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkPluginPermission from '@/components/MkPluginPermission.vue';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { isPluginPermission, usePluginPermissions } from '@/utility/plugin-permissions.js';

const props = defineProps<{
	session: Misskey.entities.AuthSessionShowResponse;
}>();

const emit = defineEmits<{
	(event: 'accepted'): void;
	(event: 'denied'): void;
}>();

const app = computed(() => props.session.app);

const permissions = computed(() => {
	return props.session.app.permission.filter((p): p is typeof Misskey.permissions[number] => typeof p === 'string');
});

const corePermissions = computed(() => permissions.value.filter(p => !isPluginPermission(p)));
const pluginPermissions = computed(() => permissions.value.filter(isPluginPermission));
const { offered: offeredPluginPermissions, loading: loadingPluginPermissions } = usePluginPermissions(props.session.app.permission.some(isPluginPermission));

const name = computed(() => {
	const el = window.document.createElement('div');
	el.textContent = app.value.name;
	return el.innerHTML;
});

function cancel() {
	//misskeyApi('auth/deny', {
	//	token: props.session.token,
	//}).then(() => {
	//	emit('denied');
	//});

	emit('denied');
}

function accept() {
	misskeyApi('auth/accept', {
		token: props.session.token,
	}).then(() => {
		emit('accepted');
	});
}
</script>

<style lang="scss" module>
.buttons {
	margin-top: 16px;
	display: flex;
	gap: 8px;
	flex-wrap: wrap;
}
</style>
