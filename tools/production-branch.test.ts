import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { standIns } from './policy/run-steps.ts';

const script = join(import.meta.dirname, 'production-branch.sh');

const REPO = 'cutenode/localnetwork';

const MAIN = '1918b3ee9e0c0ffee0c0ffee0c0ffee0c0ffee00';

const TITLE = 'production branch (ci.yml)';

const rulesetFile = (name: string) =>
	// SAFETY: the repository's own ruleset files.
	JSON.parse(readFileSync(join(import.meta.dirname, `../.github/rulesets/production-${name}.json`), 'utf8')) as {
		name: string;
	};

const HISTORY = rulesetFile('history');

const UPDATES = rulesetFile('updates');

/** GitHub as the stand-in for gh keeps it, in the STATE file. */
interface State {
	refs: Record<string, string>;
	// The environment's deployment branch policies, or null when there's no environment.
	environment: string[] | null;
	keys: { id: number; title: string; key: string; read_only: boolean }[];
	secrets: Record<string, string>;
	rulesets: { id: number; name: string }[];
}

// gh against STATE: `api` reads and writes the parts of GitHub's REST API the script calls, and
// `--jq` runs jq as gh does; `secret list`, `secret set` (from stdin) and `repo deploy-key add`
// likewise. Every call that changes something is written to CALLS. An unknown call fails, and so does
// the `api` route FAIL names (as "GET rulesets/2").
const gh = [
	'#!/usr/bin/env node',
	'const fs = require("node:fs");',
	'const { execFileSync } = require("node:child_process");',
	'const args = process.argv.slice(2);',
	'const state = JSON.parse(fs.readFileSync(process.env.STATE, "utf8"));',
	'const flag = (name) => { const at = args.indexOf(name); return at < 0 ? undefined : args[at + 1]; };',
	'const fields = Object.fromEntries(args.flatMap((a, i) => (args[i - 1] === "-f" ? [a.split("=")] : [])));',
	'const method = flag("-X") ?? "GET";',
	'const save = () => { fs.writeFileSync(process.env.STATE, JSON.stringify(state)); fs.appendFileSync(process.env.CALLS, JSON.stringify(args) + "\\n"); };',
	'const input = () => JSON.parse(fs.readFileSync(flag("--input") === "-" ? 0 : flag("--input"), "utf8"));',
	'const nextId = () => 1 + Math.max(0, ...state.keys.map((k) => k.id), ...state.rulesets.map((r) => r.id));',
	'const answer = (value) => {',
	'  if (value === undefined) { process.stderr.write("gh: Not Found (HTTP 404)\\n"); process.exit(1); }',
	'  const jq = flag("--jq");',
	'  process.stdout.write(jq ? execFileSync("jq", ["-r", jq], { input: JSON.stringify(value) }) : JSON.stringify(value));',
	'  process.exit(0);',
	'};',
	'const [command, sub] = args;',
	'if (command === "secret" && sub === "list") answer(Object.keys(state.secrets).map((name) => ({ name })));',
	'if (command === "secret" && sub === "set") { state.secrets[args[2]] = fs.readFileSync(0, "utf8"); save(); process.exit(0); }',
	'if (command === "repo" && sub === "deploy-key") {',
	'  if (!args.includes("--allow-write")) process.exit(1);',
	'  state.keys.push({ id: nextId(), title: flag("--title"), key: fs.readFileSync(args[3], "utf8"), read_only: false });',
	'  save(); process.exit(0);',
	'}',
	'if (command !== "api") process.exit(1);',
	'const path = args.find((a, i) => i > 0 && a.startsWith("repos/")).replace(`repos/${process.env.REPO}/`, "");',
	'const route = `${method} ${path}`;',
	'if (route === process.env.FAIL) { process.stderr.write("gh: Server Error (HTTP 500)\\n"); process.exit(1); }',
	'let m;',
	'if ((m = /^GET git\\/ref\\/heads\\/(.+)$/.exec(route))) answer(state.refs[m[1]] && { object: { sha: state.refs[m[1]] } });',
	'if (route === "POST git/refs") { state.refs[fields.ref.replace("refs/heads/", "")] = fields.sha; save(); answer({}); }',
	'if (route === "GET environments/production-branch/deployment-branch-policies")',
	'  answer(state.environment && { branch_policies: state.environment.map((name) => ({ name })) });',
	'if (route === "PUT environments/production-branch") {',
	'  const { deployment_branch_policy: p } = input();',
	'  if (p.protected_branches !== false || p.custom_branch_policies !== true) process.exit(1);',
	'  state.environment ??= []; save(); answer({});',
	'}',
	'if (route === "POST environments/production-branch/deployment-branch-policies") {',
	'  if (fields.type !== "branch") process.exit(1);',
	'  state.environment.push(fields.name); save(); answer({});',
	'}',
	'if (route === "GET keys") answer(state.keys);',
	'if ((m = /^DELETE keys\\/(\\d+)$/.exec(route))) { state.keys = state.keys.filter((k) => k.id !== Number(m[1])); save(); process.exit(0); }',
	'if (route === "GET rulesets") answer(state.rulesets.map(({ id, name }) => ({ id, name })));',
	'if ((m = /^GET rulesets\\/(\\d+)$/.exec(route))) answer({ ...state.rulesets.find((r) => r.id === Number(m[1])), source: process.env.REPO });',
	'if (route === "POST rulesets") { state.rulesets.push({ ...input(), id: nextId() }); save(); answer({}); }',
	'if ((m = /^PUT rulesets\\/(\\d+)$/.exec(route))) {',
	'  state.rulesets = state.rulesets.map((r) => (r.id === Number(m[1]) ? { ...input(), id: r.id } : r));',
	'  save(); answer({});',
	'}',
	'process.exit(1);',
	''
].join('\n');

const bin = standIns({
	gh,
	railway: [
		'#!/usr/bin/env node',
		"require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(['railway', ...process.argv.slice(2)]) + '\\n');",
		''
	].join('\n')
});

afterAll(bin.remove);

let dir: string;

beforeEach(() => {
	bin.reset();
	dir = mkdtempSync(join(tmpdir(), 'production-branch-'));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

const fresh = (): State => ({ refs: { main: MAIN }, environment: null, keys: [], secrets: {}, rulesets: [] });

/** Runs the script against `state`, and returns what it printed, its exit status and GitHub after it. */
const setUp = (state: State, fail = '') => {
	const file = join(dir, 'state.json');

	writeFileSync(file, JSON.stringify(state));

	const { status, stdout, stderr } = spawnSync(script, {
		encoding: 'utf8',
		env: { ...bin.env, STATE: file, REPO, GH_REPO: REPO, FAIL: fail }
	});

	// SAFETY: the stand-in for gh writes State back as JSON.
	return { status, stdout, stderr, state: JSON.parse(readFileSync(file, 'utf8')) as State };
};

const FIRST_RUN = [
	`production: created at main's ${MAIN}`,
	'production-branch environment: takes jobs from main',
	"deploy key: added, with its private half in production-branch's PRODUCTION_DEPLOY_KEY",
	`ruleset "${HISTORY.name}": created`,
	`ruleset "${UPDATES.name}": created`,
	''
].join('\n');

describe('production-branch.sh', () => {
	it('sets up the branch, the environment, the deploy key and the rulesets, then applies the Railway project', () => {
		const { status, stdout, state } = setUp(fresh());

		expect({ status, stdout }).toEqual({ status: 0, stdout: FIRST_RUN });
		expect(state.refs.production).toBe(MAIN);
		expect(state.environment).toEqual(['main']);
		expect(state.keys).toEqual([
			{ id: 1, title: TITLE, key: expect.stringMatching(/^ssh-ed25519 /), read_only: false }
		]);
		expect(state.secrets.PRODUCTION_DEPLOY_KEY).toMatch(/^-----BEGIN OPENSSH PRIVATE KEY-----\n/);
		expect(state.rulesets).toEqual([
			{ ...HISTORY, id: 2 },
			{ ...UPDATES, id: 3 }
		]);
		expect(bin.calls().at(-1)).toEqual(['railway', 'config', 'apply']);
	});

	it('changes nothing on GitHub the second time', () => {
		const { state } = setUp(fresh());

		bin.reset();

		const again = setUp(state);

		expect(again.status).toBe(0);
		expect(again.stdout).toBe(
			[
				'production: already exists',
				'production-branch environment: already takes jobs from main only',
				'deploy key: already set up',
				`ruleset "${HISTORY.name}": already matches .github/rulesets/production-history.json`,
				`ruleset "${UPDATES.name}": already matches .github/rulesets/production-updates.json`,
				''
			].join('\n')
		);
		expect(again.state).toEqual(state);
		expect(bin.calls()).toEqual([['railway', 'config', 'apply']]);
	});

	it("leaves a production branch that's moved on where it is", () => {
		const { stdout, state } = setUp({ ...fresh(), refs: { main: MAIN, production: 'abc123' } });

		expect(stdout).toMatch(/^production: already exists\n/);
		expect(state.refs.production).toBe('abc123');
	});

	it("replaces a deploy key whose private half isn't in the secret", () => {
		const { stdout, state } = setUp({
			...fresh(),
			keys: [{ id: 7, title: TITLE, key: 'ssh-ed25519 old', read_only: false }]
		});

		expect(stdout).toContain(
			"deploy key: removed key 7, whose private half wasn't in PRODUCTION_DEPLOY_KEY\ndeploy key: added"
		);
		expect(state.keys).toEqual([
			{ id: 1, title: TITLE, key: expect.stringMatching(/^ssh-ed25519 /), read_only: false }
		]);
	});

	it('leaves other read-only deploy keys alone', () => {
		const other = { id: 3, title: 'something else', key: 'ssh-ed25519 other', read_only: true };
		const { state } = setUp({ ...fresh(), keys: [other] });

		expect(state.keys).toEqual([
			other,
			{ id: 4, title: TITLE, key: expect.stringMatching(/^ssh-ed25519 /), read_only: false }
		]);
	});

	// The updates ruleset lets every deploy key through, so another one that can write could move production.
	it('changes nothing while another deploy key can write', () => {
		const writer = { id: 5, title: 'old deploy', key: 'ssh-ed25519 writer', read_only: false };
		const before = { ...fresh(), keys: [writer] };
		const { status, stdout, stderr, state } = setUp(before);

		expect({ status, stdout }).toEqual({ status: 1, stdout: '' });
		expect(stderr).toBe(
			'Nothing changed: these deploy keys can write, so the production ruleset would let them move production too. Make them read-only or remove them:\n5 old deploy\n'
		);
		expect(state).toEqual(before);
		expect(bin.calls()).toEqual([]);
	});

	it('updates a ruleset someone changed on GitHub', () => {
		const { state } = setUp(fresh());
		const loosened = { ...state, rulesets: [state.rulesets[0], { ...state.rulesets[1], bypass_actors: [] }] };

		const again = setUp(loosened);

		expect(again.stdout).toContain(
			`ruleset "${HISTORY.name}": already matches .github/rulesets/production-history.json\nruleset "${UPDATES.name}": updated to match .github/rulesets/production-updates.json\n`
		);
		expect(again.state.rulesets).toEqual(state.rulesets);
	});

	// A read that fails inside the comparison would look like a difference and rewrite the ruleset.
	it("stops when GitHub won't show a ruleset, without rewriting it", () => {
		const { state } = setUp(fresh());

		bin.reset();

		const again = setUp(state, 'GET rulesets/2');

		expect(again.status).toBe(1);
		expect(again.state).toEqual(state);
		expect(bin.calls()).toEqual([]);
	});

	it('names the other branches an existing environment lets in, for removing by hand', () => {
		const { stdout, state } = setUp({ ...fresh(), environment: ['release/*'] });

		expect(stdout).toContain(
			'production-branch environment: takes jobs from main\nproduction-branch environment: also allows release/*; remove them in its settings\n'
		);
		expect(state.environment).toEqual(['release/*', 'main']);
	});

	it('stops before Railway when GitHub refuses a change', () => {
		const { status, state } = setUp({ ...fresh(), refs: {} });

		expect(status).not.toBe(0);
		expect(state.refs).toEqual({});
		expect(bin.calls()).toEqual([]);
	});
});
