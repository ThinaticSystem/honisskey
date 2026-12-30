/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// Everything that the screen of a plugin can import from 'honiplug-kit'. build.mjs reads the names from here

export { definePlugin } from './plugin.js';
export type { Host, Notice, Slots } from './plugin.js';

export { useSurface } from './surface/use-surface.js';
export type { Surface } from './surface/use-surface.js';
export { announce } from './surface/announce.js';
export { icon } from './surface/vocabulary.js';
export { default as SurfaceView } from './surface/SurfaceView.vue';
export { default as SurfaceState } from './surface/SurfaceState.vue';
export { default as SurfaceContent } from './surface/SurfaceContent.vue';
export { default as SurfaceForm } from './surface/SurfaceForm.vue';
export { default as SurfaceField } from './surface/SurfaceField.vue';
export { default as SurfaceRun } from './surface/SurfaceRun.vue';

export { default as MkButton } from '@/components/MkButton.vue';
export { default as MkFolder } from '@/components/MkFolder.vue';
export { default as MkInfo } from '@/components/MkInfo.vue';
export { default as MkInput } from '@/components/MkInput.vue';
export { default as MkMediaRange } from '@/components/MkMediaRange.vue';
export { default as MkRadios } from '@/components/MkRadios.vue';
export { default as MkSwitch } from '@/components/MkSwitch.vue';
export { default as MkA } from '@/components/global/MkA.vue';
export { default as MkAvatar } from '@/components/global/MkAvatar.vue';
export { default as MkEmoji } from '@/components/global/MkEmoji.vue';
export { default as MkLoading } from '@/components/global/MkLoading.vue';
export { default as MkResult } from '@/components/global/MkResult.vue';
export { default as MkUserName } from '@/components/global/MkUserName.vue';
