<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- MkButton の簡易版（見た目と wait の動きを似せている） -->
<template>
<button
	class="_button"
	:class="[$style.root, { [$style.primary]: primary, [$style.gradate]: gradate, [$style.danger]: danger, [$style.rounded]: rounded, [$style.small]: small, [$style.wait]: wait }]"
	:disabled="disabled || wait"
	@click="emit('click', $event)"
>
	<span :class="$style.content"><slot></slot></span>
	<span v-if="wait" :class="$style.spinner"><i class="ti ti-loader-2"></i></span>
</button>
</template>

<script lang="ts" setup>
defineProps<{
	primary?: boolean;
	gradate?: boolean;
	danger?: boolean;
	rounded?: boolean;
	small?: boolean;
	wait?: boolean;
	disabled?: boolean;
	inline?: boolean;
}>();

const emit = defineEmits<{ (ev: 'click', e: MouseEvent): void; }>();
</script>

<style module>
.root {
	position: relative;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	min-height: 44px;
	padding: 8px 16px;
	border-radius: 5px;
	font-size: 95%;
	font-weight: bold;
	background: var(--MI_THEME-buttonBg);
	color: var(--MI_THEME-fg);
	max-width: 100%;
	text-align: center;

	&:hover:not(:disabled) {
		background: var(--MI_THEME-buttonHoverBg);
	}

	&:focus-visible {
		outline: 2px solid var(--MI_THEME-focus);
		outline-offset: 2px;
	}

	&:disabled {
		cursor: default;
	}
}

.small {
	min-height: 36px;
	padding: 6px 12px;
	font-size: 90%;
}

.rounded {
	border-radius: 999px;
}

.primary {
	background: var(--MI_THEME-accent);
	color: var(--MI_THEME-fgOnAccent);

	&:hover:not(:disabled) {
		background: var(--MI_THEME-accent);
		filter: brightness(1.08);
	}
}

.gradate {
	background: linear-gradient(90deg, var(--MI_THEME-buttonGradateA), var(--MI_THEME-buttonGradateB));
}

.danger {
	color: #fff;
	background: var(--MI_THEME-error);

	&:hover:not(:disabled) {
		background: var(--MI_THEME-error);
		filter: brightness(1.08);
	}
}

.content {
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.wait .content {
	opacity: 0.4;
}

.spinner {
	position: absolute;
	inset: 0;
	display: grid;
	place-items: center;

	& i {
		animation: mogomogo-preview-spin 1s linear infinite;
	}
}
</style>
