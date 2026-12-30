<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- The button of an operation. Takes the props of MkButton that say how it looks (small, rounded, inline ...) -->
<template>
<!-- Not `disabled` nor `wait`, which would take the focus away while it runs -->
<MkButton
	v-if="isOffered(form)"
	v-tooltip="tooltip"
	:type="submits ? 'submit' : 'button'"
	:primary="form.weight === 'primary'"
	:danger="form.weight === 'danger'"
	:iconOnly="iconOnly"
	:class="{ [$style.off]: form.busy || !form.run.enabled }"
	:aria-disabled="form.busy || !form.run.enabled"
	:aria-busy="form.busy"
	:aria-label="name === form.name ? undefined : form.name"
	:aria-description="refusal"
	@click="press"
>
	<MkLoading v-if="form.busy" :em="true"/>
	<i v-else-if="icon?.startsWith('ti ')" :class="icon"></i>
	<MkEmoji v-else-if="icon != null" :emoji="icon" ignoreMuted/>
	{{ name }}
</MkButton>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { isOffered } from './offered.js';
import { refusalText } from './texts.js';
import { iconOf } from './vocabulary.js';
import type { FormRequirement } from 'msie/adapter/dom.contract.js';
import type { Surface } from './use-surface.js';
import MkButton from '@/components/MkButton.vue';

const props = defineProps<{
	surface: Surface;
	form: FormRequirement;
	/** The name is still the one for screen readers, and the tooltip */
	iconOnly?: boolean;
	/** Shows the short name, if there is one */
	short?: boolean;
	/** The form around it runs the operation */
	submits?: boolean;
}>();

const icon = computed(() => iconOf(props.form.run));

const name = computed(() => {
	if (props.iconOnly) return '';
	return (props.short ? props.form.run.shortName : null) ?? props.form.name;
});

const refusal = computed(() => refusalText(props.form));

const tooltip = computed(() => [props.iconOnly ? props.form.name : null, refusal.value].filter(text => text != null).join('\n'));

function press(): void {
	if (!props.submits) void props.surface.submit(props.form);
}
</script>

<style lang="scss" module>
.off {
	opacity: 0.7;
	cursor: default !important;
}
</style>
