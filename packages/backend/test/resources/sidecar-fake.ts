/*
 * SPDX-FileCopyrightText: syuilo and misskey-project
 * SPDX-License-Identifier: AGPL-3.0-only
 */

// A stand-in for the executor binary, as a shell script: each use does what the file `<use>-mode` of its
// directory says, and writes down that it was started. It is started with no environment.

import * as fs from 'node:fs';
import { join } from 'node:path';

export const SLEEP = ['/run/current-system/sw/bin/sleep', '/bin/sleep', '/usr/bin/sleep'].find(path => fs.existsSync(path))!;

export const COMPATIBILITY = 'c'.repeat(64);

export type CompileMode = 'ok' | 'slow' | 'exit1' | 'exit101' | 'signal' | 'exit3' | 'exit0-early' | 'empty' | 'not-locked' | 'silent';
export type ServeMode = 'ready' | 'refused' | 'silent' | 'other-compatibility' | 'not-ready' | 'killed';

export type Fake = {
	path: string;
	compile: (mode: CompileMode) => void;
	serve: (mode: ServeMode) => void;
	/** After the second `describe` from now on the file cannot be started any more */
	vanishAfterTwoDescribes: () => void;
	/** The first word of every start: `describe`, `compile` or `serve` */
	starts: () => string[];
	read: (name: string) => string | null;
};

export function fakeExecutor(directory: string, compatibilities: string[] = [COMPATIBILITY]): Fake {
	const path = join(directory, 'fake-executor');
	const answer = JSON.stringify({
		interfaces: compatibilities.map((compatibility, i) => ({
			world: i === 0 ? 'honi:plugin-host/backend-plugin' : `honi:plugin-host/other-${i}`, witSha256: _PLUGIN_WIT_SHA256_, protocol: 1, compatibility,
		})),
		wasmtime: '52.0.1',
		target: 'x86_64-unknown-linux-gnu',
	});
	const frame = (compatibility: string, t = 'ready') => JSON.stringify({ t, compatibility });
	// A length of 4 bytes, little-endian, below 256, then the JSON
	const say = (json: string) => `printf '\\${json.length.toString(8).padStart(3, '0')}\\000\\000\\000%s' '${json}' >&3`;
	fs.writeFileSync(path, `#!/bin/sh
d='${directory}'
echo "$1" >> "$d/starts"
case "$1" in
describe)
	printf '%s' '${answer}'
	if [ -e "$d/vanish" ]; then
		if [ -e "$d/described" ]; then printf '#!/nonexistent/interpreter\\n' > "$d/fake-executor"; exit 0; fi
		: > "$d/described"
	fi
	;;
compile)
	export -p > "$d/compile-environment"
	echo "$*" > "$d/compile-arguments"
	read -r mode < "$d/compile-mode"
	case "$mode" in
	exit0-early) exit 0 ;;
	not-locked) printf 'hello\\n' >&6; exec ${SLEEP} 30 ;;
	esac
	printf 'locked\\n' >&6
	read -r word <&6 || exit 3
	echo "$word" > "$d/compile-go"
	case "$mode" in
	ok) printf 'code' >&4 ;;
	slow) ${SLEEP} 0.5; printf 'code' >&4 ;;
	exit1) echo 'no such export' >&2; exit 1 ;;
	exit101) exit 101 ;;
	signal) kill -TERM $$ ;;
	exit3) exit 3 ;;
	empty) exit 0 ;;
	silent) exec ${SLEEP} 30 ;;
	esac
	;;
serve)
	export -p > "$d/serve-environment"
	echo "$*" > "$d/serve-arguments"
	read -r mode < "$d/serve-mode"
	case "$mode" in
	refused) echo 'the table has 200000 elements, the limit is 100000' >&2; exit 1 ;;
	killed) kill -KILL $$ ;;
	silent) exec ${SLEEP} 30 ;;
	other-compatibility) ${say(frame('d'.repeat(64)))} ;;
	not-ready) ${say(frame(COMPATIBILITY, 'pong'))} ;;
	ready) ${say(frame(compatibilities[0]))} ;;
	esac
	# Waits until it is ended. What the server sends would be written down
	if read -r line <&3; then echo "$line" > "$d/serve-received"; fi
	;;
esac
`, { mode: 0o755 });
	const write = (name: string) => (mode: string) => fs.writeFileSync(join(directory, name), `${mode}\n`);
	const fake: Fake = {
		path,
		compile: write('compile-mode'),
		serve: write('serve-mode'),
		vanishAfterTwoDescribes: () => fs.writeFileSync(join(directory, 'vanish'), ''),
		starts: () => fake.read('starts')?.split('\n').filter(Boolean) ?? [],
		read: name => fs.existsSync(join(directory, name)) ? fs.readFileSync(join(directory, name), 'utf8') : null,
	};
	fake.compile('ok');
	fake.serve('ready');
	return fake;
}
