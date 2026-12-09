import { execFileSync } from 'node:child_process';
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'measure-archive.sh');

// In place of cargo: `nextest run --extract-to <dir>` leaves a test binary there, as the archive's
// extraction does, and says where. Its binaries are built for coverage, so running one writes a profile
// where LLVM_PROFILE_FILE says, or into the package's folder ($PACKAGE here).
const cargo = `#!/usr/bin/env bash
while [ $# -gt 0 ]; do case $1 in --extract-to) extract=$2; shift ;; esac; shift; done
mkdir -p "$extract/target/debug/deps"
: > "$extract/target/debug/deps/unit-0123"
echo "$extract" > "$EXTRACTED"
: > "\${LLVM_PROFILE_FILE:-$PACKAGE/default.profraw}"
`;

describe('measure-archive.sh', () => {
	let dir: string;

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'measure-archive-'));
		mkdirSync(join(dir, 'bin'));
		mkdirSync(join(dir, 'package'));
		writeFileSync(join(dir, 'bin', 'cargo'), cargo);
		writeFileSync(join(dir, 'cachegrind'), '#!/usr/bin/env bash\necho 1000\n');
		chmodSync(join(dir, 'bin', 'cargo'), 0o755);
		chmodSync(join(dir, 'cachegrind'), 0o755);
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it('measures from the extracted archive, then removes it, leaving no coverage profile in a package', () => {
		execFileSync(script, ['tests.tar.zst', join(dir, 'measured')], {
			env: {
				...process.env,
				PATH: `${join(dir, 'bin')}:${process.env.PATH}`,
				CACHEGRIND: join(dir, 'cachegrind'),
				EXTRACTED: join(dir, 'extracted'),
				PACKAGE: join(dir, 'package')
			},
			stdio: 'ignore'
		});

		const extracted = readFileSync(join(dir, 'extracted'), 'utf8').trim();

		expect(existsSync(join(dir, 'measured', 'tui-debug-instructions.json'))).toBe(true);
		expect(extracted).not.toBe('');
		expect(existsSync(extracted)).toBe(false);
		expect(readdirSync(join(dir, 'package'))).toEqual([]);
	});
});
