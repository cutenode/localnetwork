// Renames British spellings to American ones on the current tree for LOC-1770, one layer of the
// stack at a time or all at once: `node tools/american-english/rename.ts [layer] [typos config]`. It
// needs typos (the version repo-checks.yml pins) on PATH, and finds the spellings with this folder's
// en-us.toml: _typos.toml with the en-us locale and the names other programs own, under a name typos
// doesn't pick up as a config of its own. It changes files without committing. Layers, bottom to top,
// each stacked on the one below:
//
//   web       apps/web, packages/, the lexicons but locallibrary's (their Markdown too)
//   tooling   localtoolbox, tools/, .github/, flags/ and the root's own files (their Markdown too)
//   comments  Rust comments (to split it, run it and keep only crates/: `git checkout -- apps/locallibrary plugins`)
//   canceled  Rust code: cancelled, cancelling, cancellable
//   analyzed  Rust code: analyse, normalise, recognise and the rest; the mix report's analysedAt everywhere
//   color     Rust code: colour, and locallibrary's lexicons
//   docs      what's left, the Rust areas' Markdown, last; it moves en-us.toml to _typos.toml and removes this folder
//
// After each layer, regenerate what it changed:
//
//   cargo fmt --all && pnpm format && pnpm lexicons:format
//   node apps/web/scripts/pseudo-locale.ts                                    (web)
//   cargo run -p locallibrary -- rpc --emit-schema apps/locallibrary/docs/rpc  (Rust layers)
//   LOCALLIBRARY_BLESS=1 cargo nextest run --workspace --locked --no-fail-fast (captures, player
//     SVGs, the settings and plugin schemas, loclib-model's tokens)
//   gh workflow run web-screenshots.yml --ref <web branch>, then
//   pnpm -C apps/web screenshots:pull <run id>                                (web)
//
// Until the docs layer, _typos.toml keeps the `en` locale, so every layer passes CI on its own.

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';

type Typo = { type: string; path: string; line_num: number; byte_offset: number; typo: string; corrections: string[] };

const LAYERS = ['all', 'web', 'tooling', 'comments', 'canceled', 'analyzed', 'color', 'docs'] as const;

const isLayer = (name: string): name is (typeof LAYERS)[number] => LAYERS.some((known) => known === name);

const [layer = 'all', config = 'tools/american-english/en-us.toml'] = process.argv.slice(2);

// Checked before typos runs, so a misspelled layer can't pass by finding nothing to rename.
if (!isLayer(layer)) throw new Error(`no layer ${layer}`);

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' });

const loclibLexicon = (p: string) => p.startsWith('lexicons/computer/localnetwork/locallibrary/');

const isWeb = (p: string) => /^(apps\/web|packages|lexicons)\//.test(p) && !loclibLexicon(p);

const isRust = (p: string) =>
	/^(crates|apps\/locallibrary|plugins|fuzz|benchmarks|\.cargo)\//.test(p) || loclibLexicon(p) || p === 'Cargo.toml';

const family = (word: string) => {
	const w = word.toLowerCase();

	if (w.includes('colour')) return 'color';

	if (w.includes('cancel')) return 'canceled';

	return 'analyzed';
};

// A word in a // comment, outside `code` and [links], is prose: it can change apart from the code.
const inComment = (line: string, col: number) => {
	const start = line.indexOf('//');

	if (start < 0 || start > col) return false;
	const before = line.slice(start, col);
	const open = before.lastIndexOf('[');

	return (before.match(/`/g) ?? []).length % 2 === 0 && !(open >= 0 && !before.includes(']', open));
};

const inLayer = (path: string, line: string, col: number, word: string) => {
	if (path === '_typos.toml') return false;
	const md = path.endsWith('.md');
	const comment = path.endsWith('.rs') && inComment(line, col);
	// locallibrary writes the mix report's analysedAt, so the website's reader moves with the Rust.
	const mixField = !isRust(path) && line.startsWith('analysedAt', col);
	const code = isRust(path) && !md && !comment;

	switch (layer) {
		case 'all':
		case 'docs':
			return true;
		case 'web':
			return isWeb(path) && !mixField;
		case 'tooling':
			return !isWeb(path) && !isRust(path) && !mixField;
		case 'comments':
			return isRust(path) && comment;
		case 'analyzed':
			return (code && family(word) === 'analyzed') || mixField;
		case 'canceled':
		case 'color':
			return code && family(word) === layer;
	}
};

// typos exits 2 when it finds any, with the findings on stdout. Offsets are bytes, so lines are
// read as latin1 to keep one character per byte.
const found = spawnSync('typos', ['--format', 'json', '--config', config], { encoding: 'utf8', maxBuffer: 1 << 28 })
	.stdout.split('\n')
	.filter(Boolean)
	.map((l): Typo => JSON.parse(l))
	.filter((t) => t.type === 'typo' && t.line_num > 0 && t.corrections.length === 1);

const byFile = Map.groupBy(found, (t) => t.path.replace(/^\.\//, ''));

let fixed = 0;

for (const [path, typos] of byFile) {
	const lines = readFileSync(path, 'latin1').split('\n');

	const chosen = typos
		.filter((t) => inLayer(path, lines[t.line_num - 1], t.byte_offset, t.typo))
		.sort((a, b) => b.line_num - a.line_num || b.byte_offset - a.byte_offset);

	for (const t of chosen) {
		const line = lines[t.line_num - 1];
		const word = Buffer.from(t.typo).toString('utf8');
		const fix = Buffer.from(t.corrections[0]).toString('utf8');
		lines[t.line_num - 1] = line.slice(0, t.byte_offset) + fix + line.slice(t.byte_offset + word.length);
	}

	if (chosen.length) writeFileSync(path, lines.join('\n'), 'latin1');
	fixed += chosen.length;
}

console.warn(`${layer}: ${fixed} words in ${byFile.size} files`);

// What typos skips or can't do: paths, URLs, regexes, Cargo.toml, file names, the verb "analyses"
// (which it takes as the plural of analysis), and the aliases the rename makes duplicates of.
const edit = (path: string, from: RegExp, to: string) => {
	if (!existsSync(path)) return;
	const text = readFileSync(path, 'utf8');

	if (from.test(text)) writeFileSync(path, text.replace(from, to));
};

const move = (from: string, to: string) => existsSync(from) && git('mv', from, to);

const want = (...layers: string[]) => layer === 'all' || layers.includes(layer);

if (want('web')) {
	for (const f of [
		'apps/web/happyview/src/lib/record-scripts/bsky-follow.test.ts',
		'apps/web/src/lib/components/supports/supports.svelte.test.ts',
		'apps/web/src/routes/dashboard/bookings/page.svelte.test.ts'
	])
		edit(f, /harbour/g, 'harbor');
	edit('apps/web/src/lib/components/party-page.svelte.test.ts', /\/Cancelled\\s/, '/Canceled\\s');
	edit('apps/web/src/lib/server/services/bookings.test.ts', /it's cancelled\//, "it's canceled/");

	for (const shot of git('ls-files', '*__screenshots__*')
		.split('\n')
		.filter((name) => /Cancelled|Colour/.test(name)))
		move(shot, shot.replace('Cancelled', 'Canceled').replace('Colour', 'Color'));
}

if (want('tooling')) {
	edit('apps/localtoolbox/src/lib/search-sites.schema.json', /#\/\$defs\/colour/g, '#/$defs/color');
	edit('apps/localtoolbox/README.md', /#queueing-from-the-page/g, '#queuing-from-the-page');
	edit('tools/personas/personas.test.ts', /labeler\/unlabelled\.yml/, 'labeler/unlabeled.yml');
}

if (want('comments')) {
	edit('apps/locallibrary/Cargo.toml', /real colours/, 'real colors');
	edit('apps/locallibrary/Cargo.toml', /about colour depth/, 'about color depth');
	edit('crates/locallibrary/Cargo.toml', /as it's cancelled/, "as it's canceled");
}

if (want('canceled'))
	edit('crates/locallibrary/tests/it/props_tagmerge2_tags.rs', /Genre\/Cancelled/, 'Genre/Canceled');

if (want('analyzed')) {
	move('crates/loclib-tracklist/src/normalise.rs', 'crates/loclib-tracklist/src/normalize.rs');
	move('crates/loclib-tracklist/src/normalise', 'crates/loclib-tracklist/src/normalize');
	edit('crates/loclib-interop/benches/interop.rs', /traktor\/10k_analysed/, 'traktor/10k_analyzed');
	edit('crates/locallibrary/tests/it/doctor/analysis.rs', /\/Contents\/Analysed\//g, '/Contents/Analyzed/');
	edit('apps/web/src/lib/mix/fixtures/v2.mix.json', /"analysedAt"/, '"analyzedAt"');
	edit('apps/locallibrary/src/drive_cmd.rs', /^(\s*)Recognize \{/m, '$1#[command(alias = "recognise")]\n$1Recognize {');
}

if (want('analyzed', 'docs')) {
	// "analyses" as a verb. The noun (the track's analyses) stays.
	const md = layer === 'docs' ? ['*.md'] : layer === 'all' ? ['.'] : ['*.rs', '*.toml', '*.rego', '*.yml', '*.ts'];

	// git grep exits 1 when nothing matches, so this reads its output instead of throwing.
	const files = spawnSync('git', ['grep', '-l', '-I', 'analyses', '--', ...md, ':!vendor', ':!**/fixtures/**'], {
		encoding: 'utf8'
	})
		.stdout.split('\n')
		.filter(Boolean);

	for (const f of files) {
		edit(f, /(rekordbox|Engine|CodeQL|[Ii]t|group|this one|plugin|app|either|has) analyses/g, '$1 analyzes');
		edit(f, /and analyses (it|them)/g, 'and analyzes $1');
		edit(f, /^(\s*(?:\/\/! )?)analyses (a track|fails|the tracks)/gm, '$1analyzes $2');
	}
}

// The British aliases stay (`--colour`, `colour:`, `drive recognise`), so en-us.toml skips them.
if (want('color')) edit('apps/locallibrary/src/cues_cmd.rs', /\bcolor: color \}/, 'color }');

if (want('docs')) {
	edit(
		'.github/CONTRIBUTING.md',
		/checks spelling, with the repository's own words in `_typos.toml`/,
		"checks spelling in American English, with the repository's own words and the names other programs own in `_typos.toml`"
	);
	// The kit's config becomes the repository's, without the lines about the kit, and the kit goes.
	writeFileSync(
		'_typos.toml',
		readFileSync(config, 'utf8')
			.replace(/^(#.*\n)+#\n/, '')
			.replace(/ *# The rename kit .*\n *"tools\/american-english\/",\n/, '')
	);
	git('rm', '-rqf', 'tools/american-english');
	edit('knip.jsonc', / The fourth is run by hand for\n\s*\/\/ LOC-1770 \(its header says how\)\./, '');
	edit('knip.jsonc', /,\n\s*"tools\/american-english\/rename.ts"/, '');
	edit('knip.jsonc', / So is typos, which tools\/american-english runs\./, '');
	edit('knip.jsonc', /,\n\s*"typos"(?=\n\s*\])/, '');
}
