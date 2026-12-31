<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<!-- 通知の設定 -->
<template>
<div class="_gaps_s">
	<MkFolder>
		<template #label>{{ t('reminder') }}</template>
		<template #suffix>{{ reminder ? t('reminderEvery', { n: reminderIntervalMinutes }) : t('none') }}</template>

		<div class="_gaps_m">
			<SurfaceForm :surface="surface" :form="surface.form('setReminder')!" immediate/>
			<MkInput
				:modelValue="reminderIntervalMinutes"
				type="number"
				:min="REMINDER_INTERVAL_MINUTES.min"
				:max="REMINDER_INTERVAL_MINUTES.max"
				:step="1"
				manualSave
				:disabled="!reminder"
				@update:modelValue="minutes => surface.submit(interval, { minutes: String(minutes) })"
			>
				<template #label>{{ interval.fields[0].label }}</template>
				<template #suffix>{{ t('minute') }}</template>
				<template #caption>{{ interval.fields[0].messages.join('\n') }}</template>
			</MkInput>
		</div>
	</MkFolder>

	<!-- ボタンの付いた通知を出せない端末では、出さない -->
	<MkFolder v-if="canShowStatusNotification()">
		<template #label>{{ t('statusNotification') }}</template>
		<template #suffix>{{ statusNotification ? t('enabled') : t('none') }}</template>

		<div class="_gaps_m">
			<MkInfo v-if="!isNotificationPermitted()" warn>{{ t('statusNotificationNotPermitted') }}</MkInfo>
			<SurfaceForm :surface="surface" :form="surface.form('setStatusNotification')!" immediate/>
		</div>
	</MkFolder>
</div>
</template>

<script lang="ts" setup>
import { computed } from 'vue';
import { MkFolder, MkInfo, MkInput, SurfaceForm } from 'honiplug-kit';
import { canShowStatusNotification, isNotificationPermitted } from './notifications.js';
import { useScreen } from './screen.js';
import { REMINDER_INTERVAL_MINUTES } from './session/notification-settings.js';

const { host: { t }, session: { settings }, surface } = useScreen();
const { reminder, reminderIntervalMinutes, statusNotification } = settings;

const interval = computed(() => surface.form('setReminderInterval')!);
</script>
