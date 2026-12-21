<!--
SPDX-FileCopyrightText: syuilo and misskey-project
SPDX-License-Identifier: AGPL-3.0-only
-->

<template>
<PageWithHeader>
	<div class="_spacer" style="--MI_SPACER-w: 700px;">
		<div class="_gaps">
			<MkInfo v-if="loaded && !mogomogoEnabled" warn>{{ i18n.ts._mogomogo.disabled }}</MkInfo>

			<template v-else-if="loaded">
				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.yourRoom }}</div>
					<div :class="$style.description">{{ i18n.ts._mogomogo.description }}</div>

					<div v-if="$i" :class="$style.host">
						<MkAvatar :class="$style.hostAvatar" :user="$i"/>
						<div class="_gaps_s" :class="$style.hostBody">
							<div v-if="hosting.status === 'live'" :class="$style.listeners">
								<i class="ti ti-headphones"></i> {{ i18n.tsx._mogomogo.listenersCount({ n: hosting.listenersCount }) }}
							</div>
							<MkButton :class="$style.deviceButton" small @click="chooseDevice">
								<i class="ti ti-microphone"></i> {{ i18n.ts._mogomogo.inputDevice }}: {{ deviceLabel }}
							</MkButton>
							<div class="_buttons">
								<MkButton v-if="hosting.status === 'live' || hosting.status === 'stopping'" danger rounded :wait="hosting.status === 'stopping'" @click="close">
									<i class="ti ti-player-stop"></i> {{ i18n.ts._mogomogo.closeRoom }}
								</MkButton>
								<MkButton v-else primary gradate rounded :wait="hosting.status === 'starting'" @click="open">
									<i class="ti ti-music"></i> {{ i18n.ts._mogomogo.openRoom }}
								</MkButton>
							</div>
							<div :class="$style.note">{{ i18n.ts._mogomogo.audioQualityNote }}</div>
						</div>
					</div>
				</div>

				<div class="_panel" :class="$style.section">
					<div :class="$style.sectionTitle">{{ i18n.ts._mogomogo.openRooms }}</div>
					<MkLoading v-if="roomsFetching"/>
					<div v-else-if="otherRooms.length === 0" :class="$style.empty">{{ i18n.ts._mogomogo.noOpenRooms }}</div>
					<div v-else :class="$style.rooms">
						<div v-for="user in otherRooms" :key="user.id" :class="$style.room">
							<MkAvatar :class="$style.roomAvatar" :user="user" link preview/>
							<div :class="$style.roomBody">
								<MkUserName :user="user" :nowrap="true"/>
								<div :class="$style.roomAcct"><MkAcct :user="user"/></div>
							</div>
							<MkButton v-if="listeningRooms.has(user.id)" rounded small :wait="listeningRooms.get(user.id)?.status === 'connecting'" @click="leave(user)">
								<i class="ti ti-door-exit"></i> {{ i18n.ts._mogomogo.leave }}
							</MkButton>
							<MkButton v-else-if="$i" primary rounded small @click="listen(user)">
								<i class="ti ti-headphones"></i> {{ i18n.ts._mogomogo.listen }}
							</MkButton>
						</div>
					</div>
				</div>
			</template>

			<MkLoading v-else/>
		</div>
	</div>
</PageWithHeader>
</template>

<script lang="ts" setup>
import { computed, onMounted, ref, watch } from 'vue';
import * as Misskey from 'misskey-js';
import MkButton from '@/components/MkButton.vue';
import MkInfo from '@/components/MkInfo.vue';
import * as os from '@/os.js';
import { $i } from '@/i.js';
import { i18n } from '@/i18n.js';
import { definePage } from '@/page.js';
import {
	fetchRooms,
	hosting,
	initMogomogo,
	listAudioInputDevices,
	listeningRooms,
	mogomogoEnabled,
	mogomogoingUserIds,
	startHosting,
	startListening,
	stopHosting,
	stopListening,
	switchHostingDevice,
} from '@/utility/mogomogo/index.js';

const loaded = ref(false);
const rooms = ref<Misskey.entities.UserLite[]>([]);
const roomsFetching = ref(true);
const devices = ref<MediaDeviceInfo[]>([]);

const otherRooms = computed(() => rooms.value.filter(user => user.id !== $i?.id && mogomogoingUserIds.has(user.id)));

const deviceLabel = computed(() => {
	if (hosting.deviceId == null) return i18n.ts._mogomogo.defaultDevice;
	return devices.value.find(device => device.deviceId === hosting.deviceId)?.label || hosting.deviceId;
});

async function refresh() {
	roomsFetching.value = true;
	try {
		rooms.value = await fetchRooms();
	} finally {
		roomsFetching.value = false;
	}
}

// 誰かが部屋を開いたら一覧を取り直す
watch(() => mogomogoingUserIds.size, (now, before) => {
	if (now > before) refresh();
});

async function chooseDevice() {
	devices.value = await listAudioInputDevices();
	const { canceled, result } = await os.select({
		title: i18n.ts._mogomogo.inputDevice,
		items: [
			{ value: '', label: i18n.ts._mogomogo.defaultDevice },
			...devices.value.map((device, i) => ({ value: device.deviceId, label: device.label || `${i18n.ts._mogomogo.inputDevice} ${i + 1}` })),
		],
		default: hosting.deviceId ?? '',
	});
	if (canceled) return;
	await switchHostingDevice(result === '' || result == null ? null : result).catch(err => {
		os.alert({ type: 'error', text: String(err) });
	});
}

async function open() {
	try {
		await startHosting();
		// マイクの許可後はデバイス名が取れる
		devices.value = await listAudioInputDevices();
	} catch (err) {
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToStart, text: err instanceof Error ? err.message : String(err) });
	}
}

async function close() {
	await stopHosting();
}

async function listen(user: Misskey.entities.UserLite) {
	try {
		await startListening(user);
	} catch (err) {
		os.alert({ type: 'error', title: i18n.ts._mogomogo.failedToListen, text: err instanceof Error ? err.message : String(err) });
	}
}

async function leave(user: Misskey.entities.UserLite) {
	await stopListening(user.id);
}

onMounted(async () => {
	await initMogomogo({ stream: null }).catch(() => {});
	loaded.value = true;
	if (mogomogoEnabled.value) await refresh();
});

definePage(() => ({
	title: i18n.ts._mogomogo.mogomogo,
	icon: 'ti ti-music',
}));
</script>

<style lang="scss" module>
.section {
	padding: 20px;
}

.sectionTitle {
	font-weight: bold;
	margin-bottom: 8px;
}

.description,
.note,
.empty {
	font-size: 0.9em;
	opacity: 0.8;
}

.description {
	margin-bottom: 16px;
}

.host {
	display: flex;
	gap: 16px;
	align-items: flex-start;
}

.hostAvatar {
	width: 64px;
	height: 64px;
	margin: 16px 8px 0;
}

.hostBody {
	flex: 1;
	min-width: 0;
}

.listeners {
	font-weight: bold;
	color: var(--MI_THEME-accent);
}

.deviceButton {
	max-width: 100%;
	overflow: hidden;
	text-overflow: ellipsis;
	white-space: nowrap;
}

.rooms {
	display: grid;
	gap: 12px;
}

.room {
	display: flex;
	align-items: center;
	gap: 12px;
}

.roomAvatar {
	width: 46px;
	height: 46px;
	margin-top: 8px;
}

.roomBody {
	flex: 1;
	min-width: 0;
	overflow: hidden;
}

.roomAcct {
	font-size: 0.85em;
	opacity: 0.7;
}
</style>
