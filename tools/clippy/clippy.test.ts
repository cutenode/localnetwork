import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Cargo, clippy } from './clippy.ts';

// Real output of clippy 1.96's `cargo clippy --all-targets --message-format=json` over a workspace of
// two crates, with its paths moved under /work. crates/ok/src/lib.rs has `return 1;` on line 5, which
// clippy's needless_return flags, for the library and again for its tests. crates/broken/src/lib.rs
// has the same, and returns "two" from a `-> u8` on line 10, a compile error that keeps its lints from
// running. warnings.jsonl is error.jsonl without the broken crate's messages and the build's end.
const fixture = (name: string) => readFileSync(join(import.meta.dirname, 'fixtures', name), 'utf8');

const OK = 'crates/ok/src/lib.rs';

const BROKEN = 'crates/broken/src/lib.rs';

const COMMAND = ['cargo', 'clippy', '--workspace', '--all-targets', '--locked', '--', '-D', 'warnings'];

const NOTE = "note: crates/ok/src/lib.rs:5: unneeded `return` statement, on a line the branch doesn't change";

/** A cargo that runs nothing: the workspace is the working directory, and clippy's run gives `stdout` and `status`. */
const cargo =
	(stdout: string, status = 0, seen: string[][] = []): Cargo =>
	(args) => {
		seen.push(args);

		return args[0] === 'locate-project'
			? { status: 0, stdout: `${join(process.cwd(), 'Cargo.toml')}\n` }
			: { status, stdout };
	};

const changing = (lines: Record<string, number[]>) => ({
	files: Object.keys(lines),
	lines: new Map(Object.entries(lines))
});

describe('clippy', () => {
	it("passes with a note for a warning on a line the branch doesn't change", () => {
		expect(clippy(COMMAND, changing({ [OK]: [1, 6] }), cargo(fixture('warnings.jsonl')))).toEqual({
			lines: [
				NOTE,
				"clippy: warnings elsewhere, which CI's clippy still fails on: 1",
				'clippy: no warnings on lines the branch changes'
			],
			ok: true
		});
	});

	it('fails on the same warning once the branch changes its line, showing it once, as clippy does', () => {
		const { lines, ok } = clippy(COMMAND, changing({ [OK]: [5] }), cargo(fixture('warnings.jsonl')));

		expect(ok).toBe(false);
		expect(lines).toHaveLength(2);
		expect(lines[0]).toMatch(/^warning: unneeded `return` statement\n --> crates\/ok\/src\/lib\.rs:5:5\n/);
		expect(lines[1]).toBe('clippy: warnings on lines the branch changes: 1');
	});

	it("counts every line of a file the diff doesn't have yet, as a new file git doesn't track", () => {
		const changes = { files: [OK], lines: new Map<string, number[]>() };

		expect(clippy(COMMAND, changes, cargo(fixture('warnings.jsonl'))).ok).toBe(false);
	});

	it("fails on a compile error on a line the branch doesn't change", () => {
		const { lines, ok } = clippy(COMMAND, changing({ [OK]: [1], [BROKEN]: [1] }), cargo(fixture('error.jsonl'), 101));

		expect(ok).toBe(false);
		expect(
			lines.filter((line) => line.startsWith('error[E0308]: mismatched types\n  --> crates/broken/src/lib.rs:10:5\n'))
		).toHaveLength(1);
		expect(lines).toContain(NOTE);
		expect(lines.at(-1)).toBe('clippy: cargo clippy exited 101');
	});

	it("fails when cargo does, even with nothing to show (a build script's failure, say)", () => {
		expect(clippy(COMMAND, changing({ [OK]: [1] }), cargo('', 101))).toEqual({
			lines: ['clippy: cargo clippy exited 101'],
			ok: false
		});
	});

	it('runs the command as JSON and without -D warnings, from the workspace --manifest-path names', () => {
		const seen: string[][] = [];
		const command = ['cargo', 'clippy', '--manifest-path', 'fuzz/Cargo.toml', '--locked', '--', '-D', 'warnings'];

		expect(clippy(command, changing({ [OK]: [1] }), cargo('', 0, seen)).ok).toBe(true);
		expect(seen).toEqual([
			['locate-project', '--workspace', '--message-format', 'plain', '--manifest-path', 'fuzz/Cargo.toml'],
			['clippy', '--message-format=json', '--manifest-path', 'fuzz/Cargo.toml', '--locked']
		]);
	});

	it('runs nothing when the branch changes nothing the Rust workspaces build from', () => {
		const seen: string[][] = [];

		expect(
			clippy(COMMAND, changing({ 'apps/web/src/app.ts': [1], 'crates/ok/README.md': [1] }), cargo('', 0, seen))
		).toEqual({
			lines: ['clippy: the branch changes nothing the Rust workspaces build from'],
			ok: true
		});
		expect(seen).toEqual([]);
	});

	it('runs for a branch that only deletes a Rust file', () => {
		const changes = { files: ['crates/ok/src/gone.rs'], lines: new Map<string, number[]>() };

		expect(clippy(COMMAND, changes, cargo('', 101)).ok).toBe(false);
	});

	it.each([
		[['cargo', 'build', '--', '-D', 'warnings']],
		[['cargo', 'clippy', '--workspace']],
		[['pnpm', 'clippy', '--', '-D', 'warnings']]
	])('refuses %j, which is no clippy command CI runs', (command) => {
		expect(clippy(command, changing({ [OK]: [1] }), cargo(''))).toEqual({
			lines: ['usage: cli.ts cargo clippy <args> -- -D warnings'],
			ok: false
		});
	});
});
