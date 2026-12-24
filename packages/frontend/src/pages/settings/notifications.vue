<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<SearchMarker path="/settings/notifications" :label="i18n.ts.notifications" :keywords="['notifications']" icon="ti ti-bell">
	<div class="_gaps_m">
		<MkFeatureBanner icon="/fluent-emoji/1f514.png" color="#ffff00">
			<SearchText>{{ i18n.ts._settings.notificationsBanner }}</SearchText>
		</MkFeatureBanner>

		<FormSection first>
			<template #label>{{ i18n.ts.notificationRecieveConfig }}</template>
			<div class="_gaps_s">
				<template v-for="type in configurableNotificationTypes" :key="type">
					<MkFolder>
						<template #label>{{ i18n.ts._notification._types[type] }}</template>
						<template #suffix>
							{{
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'never' ? i18n.ts.none :
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'following' ? i18n.ts.following :
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'follower' ? i18n.ts.followers :
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'mutualFollow' ? i18n.ts.mutualFollow :
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'followingOrFollower' ? i18n.ts.followingOrFollower :
								$i.notificationRecieveConfig[type as (typeof configurableNotificationTypes)[number]]?.type === 'list' ? i18n.ts.userList :
								i18n.ts.all
							}}
						</template>

						<XNotificationConfig
							:userLists="userLists"
							:value="$i.notificationRecieveConfig[type] ?? { type: 'all' }"
							:configurableTypes="(onlyOnOrOffNotificationTypes as string[]).includes(type) ? ['all', 'never'] : undefined"
							@update="(res) => updateReceiveConfig(type, res)"
						/>
					</MkFolder>

					<!-- モゴモゴの通知はこの端末に出すもの。ほかの種類と同じように畳み、「予約投稿が失敗した」の後に並べる -->
					<template v-if="type === 'scheduledNotePostFailed' && mogomogoEnabled">
						<SearchMarker :keywords="['mogomogo', 'reminder', 'notification']">
							<MkFolder>
								<template #label><SearchLabel>{{ i18n.ts._mogomogo.reminder }}</SearchLabel></template>
								<template #suffix>{{ mogomogoSettings.reminder ? i18n.tsx._mogomogo.reminderEvery({ n: mogomogoSettings.reminderIntervalMinutes }) : i18n.ts.none }}</template>

								<div class="_gaps_m">
									<MkSwitch :modelValue="mogomogoSettings.reminder" @update:modelValue="v => updateMogomogoNotificationSettings({ reminder: v })">
										<template #label>{{ i18n.ts.enable }}</template>
									</MkSwitch>
									<SearchMarker :keywords="['mogomogo', 'reminder', 'interval']">
										<MkInput v-model="mogomogoReminderIntervalMinutes" type="number" :min="REMINDER_INTERVAL_MINUTES_MIN" :max="REMINDER_INTERVAL_MINUTES_MAX" step="1" inputmode="numeric" manualSave :disabled="!mogomogoSettings.reminder">
											<template #label><SearchLabel>{{ i18n.ts._mogomogo.reminderInterval }}</SearchLabel></template>
											<template #suffix>{{ i18n.ts._time.minute }}</template>
										</MkInput>
									</SearchMarker>
								</div>
							</MkFolder>
						</SearchMarker>

						<SearchMarker v-if="mogomogoStatusNotificationSupported" :keywords="['mogomogo', 'notification', 'status']">
							<MkFolder>
								<template #label><SearchLabel>{{ i18n.ts._mogomogo.statusNotification }}</SearchLabel></template>
								<template #suffix>{{ mogomogoSettings.statusNotification ? i18n.ts.enabled : i18n.ts.none }}</template>

								<div class="_gaps_m">
									<MkInfo v-if="mogomogoNotificationLimited" warn>{{ i18n.ts._mogomogo.statusNotificationNotPermitted }}</MkInfo>
									<MkSwitch :modelValue="mogomogoSettings.statusNotification" @update:modelValue="v => updateMogomogoNotificationSettings({ statusNotification: v })">
										<template #label>{{ i18n.ts.enable }}</template>
										<template #caption><SearchText>{{ i18n.ts._mogomogo.statusNotificationDescription }}</SearchText></template>
									</MkSwitch>
								</div>
							</MkFolder>
						</SearchMarker>
					</template>
				</template>
			</div>
		</FormSection>

		<FormSection>
			<SearchMarker
				:keywords="['notify', 'hide', 'user']"
			>
				<MkFolder>
					<template #label><SearchLabel>{{ i18n.ts.notifyUsers }}</SearchLabel></template>
					<MkPagination v-slot="{items}" :paginator="notifyUserPaginator" withControl>
						<div class="_gaps_s">
							<div v-for="item in items" :key="item.id">
								<div :class="$style.userItemMain">
									<MkA :class="$style.userItemMainBody" :to="userPage(item.followee!)">
										<MkUserCardMini :user="item.followee!"/>
									</MkA>
									<button class="_button" :class="$style.notifyMenu" @click="showNotifyMenu(item.followee!, $event)"><i class="ti ti-dots"></i></button>
								</div>
							</div>
						</div>
					</MkPagination>
				</MkFolder>
			</SearchMarker>
		</FormSection>
		<FormSection>
			<div class="_gaps_m">
				<FormLink to="/settings/sounds">{{ i18n.ts.notificationSoundSettings }}</FormLink>
			</div>
		</FormSection>
		<FormSection>
			<div class="_gaps_s">
				<MkButton @click="readAllNotifications">{{ i18n.ts.markAsReadAllNotifications }}</MkButton>
				<MkButton @click="testNotification">{{ i18n.ts._notification.sendTestNotification }}</MkButton>
				<MkButton @click="flushNotification">{{ i18n.ts._notification.flushNotification }}</MkButton>
			</div>
		</FormSection>
		<FormSection>
			<template #label>{{ i18n.ts.pushNotification }}</template>

			<div class="_gaps_m">
				<MkPushNotificationAllowButton ref="allowButton"/>
				<MkSwitch :disabled="!pushRegistrationInServer" :modelValue="sendReadMessage" @update:modelValue="onChangeSendReadMessage">
					<template #label>{{ i18n.ts.sendPushNotificationReadMessage }}</template>
					<template #caption>{{ i18n.ts.sendPushNotificationReadMessageCaption }}</template>
				</MkSwitch>
			</div>
		</FormSection>
	</div>
</SearchMarker>
</template>

<script lang="ts" setup>
import { useTemplateRef, computed, ref, markRaw } from 'vue';
import { notificationTypes } from 'misskey-js';
import * as Misskey from 'misskey-js';
import XNotificationConfig from './notifications.notification-config.vue';
import type { NotificationConfig } from './notifications.notification-config.vue';
import FormLink from '@/components/form/link.vue';
import FormSection from '@/components/form/section.vue';
import MkFolder from '@/components/MkFolder.vue';
import MkSwitch from '@/components/MkSwitch.vue';
import MkButton from '@/components/MkButton.vue';
import * as os from '@/os.js';
import { ensureSignin } from '@/i.js';
import { misskeyApi } from '@/utility/misskey-api.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import MkPushNotificationAllowButton from '@/components/MkPushNotificationAllowButton.vue';
import MkFeatureBanner from '@/components/MkFeatureBanner.vue';
import { Paginator } from '@/utility/paginator.js';
import MkPagination from '@/components/MkPagination.vue';
import { userPage } from '@@/js/user.js';
import MkUserCardMini from '@/components/MkUserCardMini.vue';
import MkInfo from '@/components/MkInfo.vue';
import MkInput from '@/components/MkInput.vue';
import { isReminderLimitedToForeground } from '@/utility/mogomogo/reminder.js';
import { mogomogoEnabled } from '@/utility/mogomogo/config.js';
import { isStatusNotificationSupported } from '@/utility/mogomogo/status-notification.js';
import { mogomogoNotificationSettings as mogomogoSettings, REMINDER_INTERVAL_MINUTES_MAX, REMINDER_INTERVAL_MINUTES_MIN, updateMogomogoNotificationSettings } from '@/utility/mogomogo/notification-settings.js';

const $i = ensureSignin();

// 1分から1日までの整数だけ受け付けて、保存ボタンでアカウントに保存する
const mogomogoReminderIntervalMinutes = computed<number>({
	get: () => mogomogoSettings.value.reminderIntervalMinutes,
	set: value => {
		const minutes = Number(value);
		if (!Number.isInteger(minutes) || minutes < REMINDER_INTERVAL_MINUTES_MIN || minutes > REMINDER_INTERVAL_MINUTES_MAX) {
			os.alert({ type: 'error', text: i18n.tsx._mogomogo.reminderIntervalOutOfRange({ min: REMINDER_INTERVAL_MINUTES_MIN, max: REMINDER_INTERVAL_MINUTES_MAX }) });
			return;
		}
		updateMogomogoNotificationSettings({ reminderIntervalMinutes: minutes });
	},
});
const mogomogoStatusNotificationSupported = isStatusNotificationSupported();
// 通知が許可されていないと、Misskey を開いているときにしかお知らせできない
const mogomogoNotificationLimited = isReminderLimitedToForeground();

async function showNotifyMenu(user: Misskey.entities.UserDetailed, ev: PointerEvent) {
	os.popupMenu([{
		text: (user.notify === 'normal') ? i18n.ts.unnotifyNotes : i18n.ts.notifyNotes,
		icon: (user.notify === 'normal') ? 'ti ti-x' : 'ti ti-plus',
		action: async () => {
			await os.apiWithDialog('following/update', {
				userId: user.id,
				notify: user.notify === 'normal' ? 'none' : 'normal',
			}).then(() => {
				user.notify = user.notify === 'normal' ? 'none' : 'normal';
			});
		},
	}], ev.currentTarget ?? ev.target);
}

const notifyUserPaginator = markRaw(new Paginator('following/list', {
	limit: 10,
	params: {
		notification: true,
	},
}));

const nonConfigurableNotificationTypes = ['note', 'roleAssigned', 'followRequestAccepted', 'test', 'exportCompleted'] as const satisfies (typeof notificationTypes[number])[];

const configurableNotificationTypes = notificationTypes.filter(type => !nonConfigurableNotificationTypes.includes(type as any)) as Exclude<typeof notificationTypes[number], typeof nonConfigurableNotificationTypes[number]>[];

const onlyOnOrOffNotificationTypes = ['app', 'achievementEarned', 'login', 'createToken', 'scheduledNotePosted', 'scheduledNotePostFailed'] as const satisfies (typeof notificationTypes[number])[];

const allowButton = useTemplateRef('allowButton');
const pushRegistrationInServer = computed(() => allowButton.value?.pushRegistrationInServer);
const sendReadMessage = computed(() => pushRegistrationInServer.value?.sendReadMessage || false);
const userLists = await misskeyApi('users/lists/list');

async function readAllNotifications() {
	await os.apiWithDialog('notifications/mark-all-as-read', {});
}

async function updateReceiveConfig(type: typeof notificationTypes[number], value: NotificationConfig) {
	await os.apiWithDialog('i/update', {
		notificationRecieveConfig: {
			...$i.notificationRecieveConfig,
			[type]: value,
		},
	}).then(i => {
		$i.notificationRecieveConfig = i.notificationRecieveConfig;
	});
}

function onChangeSendReadMessage(v: boolean) {
	if (!pushRegistrationInServer.value) return;

	os.apiWithDialog('sw/update-registration', {
		endpoint: pushRegistrationInServer.value.endpoint,
		sendReadMessage: v,
	}).then(res => {
		if (!allowButton.value)	return;
		allowButton.value.pushRegistrationInServer = res;
	});
}

function testNotification(): void {
	misskeyApi('notifications/test-notification');
}

async function flushNotification() {
	const { canceled } = await os.confirm({
		type: 'warning',
		text: i18n.ts.resetAreYouSure,
	});

	if (canceled) return;

	os.apiWithDialog('notifications/flush', {});
}

const headerActions = computed(() => []);

const headerTabs = computed(() => []);

definePage(() => ({
	title: i18n.ts.notifications,
	icon: 'ti ti-bell',
}));
</script>

<style lang="scss" module>
.userItemMain {
	display: flex;
}

.userItemMainBody {
	flex: 1;
	min-width: 0;
	margin-right: 8px;

	&:hover {
		text-decoration: none;
	}
}

.notifyMenu {
	width: 32px;
	height: 32px;
	align-self: center;
}
</style>
