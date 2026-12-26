/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A server process of its own that asks its cache for machine code once, told by the tests when to begin: the
// bundle of sidecar/machine-code.ts is named by C3B_BUNDLE. It tells the tests each phase and the result.

export const PREPARING_PROCESS = `
const { createMachineCodeCache } = await import(process.env.C3B_BUNDLE);
const request = JSON.parse(process.env.C3B_REQUEST);
const cache = createMachineCodeCache(request.places);
process.on('message', async message => {
	if (message !== 'go') return;
	const result = await cache.prepare(request.component, { onProgress: phase => process.send({ phase }) });
	if (result.ok) await result.code.file.close();
	process.send({ result: result.ok ? { ok: true, how: result.code.how, sha256: result.code.sha256 } : result }, () => process.exit(0));
});
process.send({ ready: true });
`;
