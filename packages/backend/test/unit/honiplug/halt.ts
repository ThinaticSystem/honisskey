/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// What is counted against a plugin and what is not, and what is said of one that is halted

import * as assert from 'node:assert';
import { fileURLToPath } from 'node:url';
import { describe, test } from 'vitest';
import { FailureTally, isServerSide, ServerHealth } from '@/core/honiplug/runtime/failures.js';
import { haltNotice, haltReason } from '@/core/honiplug/HoniPlugHaltService.js';

const root = fileURLToPath(new URL('../../../../../', import.meta.url));
const limits = { failures: 3, failureWindowMs: 60_000, failuresWithoutSuccess: 5, failuresPerDay: 20, dayMs: 86_400_000 };

describe('plugin failures: how many are too many', () => {
	test('three within 60 seconds', () => {
		const tally = new FailureTally(limits);
		assert.deepStrictEqual([tally.add(0), tally.add(1), tally.add(59_999)], [null, null, '3 failures within 60s']);
	});

	test('five without a success, however far apart', () => {
		const tally = new FailureTally(limits);
		const found = [0, 1, 2, 3].map(hour => tally.add(hour * 3_600_000));
		assert.deepStrictEqual([...found, tally.add(4 * 3_600_000)], [null, null, null, null, '5 failures without a success']);
	});

	test('twenty within a day, also with successes in between; an older one is forgotten', () => {
		const tally = new FailureTally(limits);
		for (let i = 0; i < 19; i++) {
			assert.strictEqual(tally.add(i * 61_000), null);
			tally.success();
		}
		assert.strictEqual(tally.add(19 * 61_000), '20 failures within 24h');
		tally.success();
		assert.strictEqual(tally.add(86_400_000 + 19 * 61_000), null);
	});
});

describe('plugin failures: what a server behind the host is to blame for', () => {
	const error = (message: string, fields: Record<string, unknown> = {}) => Object.assign(new Error(message), fields);

	test.each([
		['a refused connection', error('connect', { code: 'ECONNREFUSED' })],
		['a database that shuts down', error('terminating connection', { driverError: { code: '57P01' } })],
		['a closed connection to Valkey', error('Connection is closed.')],
		['Valkey without memory', error('OOM command not allowed when used memory > \'maxmemory\'.', { name: 'ReplyError' })],
	])('%s', (_, found) => assert.strictEqual(isServerSide(found), true));

	test.each([
		['a value of another type, which a component can bring about', error('WRONGTYPE Operation against a key holding the wrong kind of value', { name: 'ReplyError' })],
		['a statement that is refused', error('invalid input syntax', { driverError: { code: '22P02' } })],
		['anything else', error('boom')],
	])('not %s', (_, found) => assert.strictEqual(isServerSide(found), false));

	test('a server that does not answer the host\'s own question, now or a moment ago', async () => {
		let answers = true;
		const health = new ServerHealth([() => answers ? Promise.resolve() : new Promise(() => {})], { probeMs: 50, troubleWindowMs: 200 });
		assert.strictEqual(await health.troubled(), false);
		answers = false;
		assert.strictEqual(await health.troubled(), true);
		answers = true;
		assert.strictEqual(await health.troubled(), true);
		await new Promise(done => setTimeout(done, 250));
		assert.strictEqual(await health.troubled(), false);
	});
});

describe('plugin halt: the words', () => {
	test('one line of a bounded length that can be stored', () => {
		const reason = haltReason(`a\nb\ud800${'x'.repeat(2_000)}`);
		assert.ok(reason.startsWith('a b\ufffd') && reason.length <= 1_024, `${reason.length}`);
	});

	test('the notification is in Japanese where the language has no words of its own, and nothing of the reason is markup', async () => {
		const notice = await haltNotice(root, null, 'p', '@admin </plain> https://example.com/\nsecond');
		assert.strictEqual(notice.header, 'プラグインを止めました');
		assert.ok(notice.body.includes('プラグイン「p」'), notice.body);
		assert.ok(notice.body.includes('<plain>@admin   https://example.com/ second</plain>'), notice.body);
		assert.deepStrictEqual(await haltNotice(root, '../../secret', 'p', 'r'), await haltNotice(root, 'ja-JP', 'p', 'r'));
	});
});
