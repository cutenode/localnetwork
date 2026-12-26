// The HTML pages .github/workflows/pr-artifacts.yml publishes on a pull request, built from a run's
// downloaded artifacts, one folder each. GitHub shows an embedded_html artifact without scripts or
// network, so the images go in as data URIs, every name from the run is escaped, and a run summary's
// Markdown is rendered with marked and then sanitized with DOMPurify.
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import createDOMPurify from 'dompurify';
import { escapeUTF8 as escape } from 'entities/escape';
import { JSDOM } from 'jsdom';
import { marked } from 'marked';
import picomatch from 'picomatch';
import type { Kind, Run } from './plan.ts';

interface Image {
	label: string;
	file: string;
}

interface Story {
	title: string;
	note: string;
	images: Image[];
}

/** How many characters of data URIs a page holds; the stories past it are listed without their images. */
export const BUDGET = 5_000_000;

/** Every file under `dir` in the artifacts `kind` reads, as paths from inside its artifact's folder, each with its path on disk. */
const files = (dir: string, { artifacts }: Kind) =>
	readdirSync(dir, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => {
			const file = join(entry.parentPath, entry.name);
			const [artifact, ...path] = relative(dir, file).split(sep);

			return { file, artifact, path: path.join('/') };
		})
		.filter(({ artifact }) => picomatch.isMatch(artifact, artifacts));

/** A story's images, keyed by their role, in the order `labels` gives the roles. */
const stories = (
	shots: { title: string; role: string; file: string }[],
	labels: Record<string, string>,
	note: (roles: Map<string, string>) => string
): Story[] => {
	const byTitle = new Map<string, Map<string, string>>();

	for (const { title, role, file } of shots) byTitle.set(title, (byTitle.get(title) ?? new Map()).set(role, file));

	return [...byTitle].map(([title, roles]) => ({
		title,
		note: note(roles),
		images: Object.entries(labels).flatMap(([role, label]) => {
			const file = roles.get(role);

			return file === undefined ? [] : [{ label, file }];
		})
	}));
};

/** The story-screenshots action's files: `<stories file>/<story>-<role>-<project>.png`, the role as Vitest names it. */
const SHOT = /^(?<story>.+)-(?<role>expected|actual|diff|reference)-(?<project>[^/]+)\.png$/;

const failures = (dir: string, kind: Kind) =>
	stories(
		files(dir, kind).flatMap(({ file, path }) => {
			const match = SHOT.exec(path)?.groups;

			return match === undefined ? [] : [{ title: `${match.story} (${match.project})`, role: match.role, file }];
		}),
		{ expected: 'Saved', actual: 'Drawn', reference: 'Drawn', diff: 'Difference' },
		(roles) => (roles.has('reference') ? 'has no saved screenshot' : "doesn't match its saved screenshot")
	);

/** redraws.ts's and previews.ts's files: `before/<path>` as the base has it and `after/<path>` as the head drew it. */
const pairs = (dir: string, kind: Kind) =>
	stories(
		files(dir, kind).flatMap(({ file, path }) => {
			const [role, ...rest] = path.split('/');

			const title = rest
				.join('/')
				.replace('/__screenshots__/', '/')
				.replace(/\.png$/, '');

			return role === 'before' || role === 'after' ? [{ title, role, file }] : [];
		}),
		{ before: 'Before', after: 'After' },
		(roles) => (roles.size === 2 ? 'changed' : roles.has('before') ? 'is gone' : 'is new')
	);

const plural = (count: number, one: string, more: string) => `${count} ${count === 1 ? one : more}`;

/** How Discord, iMessage and Bluesky show a link's card, each a class in STYLE. */
const FRAMES = [
	['discord', 'Discord'],
	['imessage', 'iMessage'],
	['bluesky', 'Bluesky']
] as const;

const STYLE = `:root { color-scheme: light dark; --fg: #1b1f1d; --muted: #5d6662; --line: #d5dbd8; --bg: #fff; --check: #e6e9e7; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8eeeb; --muted: #9aa6a1; --line: #2a332f; --bg: #121614; --check: #1d2421; } }
body { margin: 0; background: var(--bg); color: var(--fg); font: 14px/1.5 system-ui, sans-serif; }
main { padding: 16px; display: grid; grid-template-columns: minmax(0, 1fr); gap: 20px; }
h1 { font-size: 1.4rem; margin: 0; } h2 { font-size: 1rem; margin: 0; overflow-wrap: anywhere; }
p { margin: 0; color: var(--muted); }
section { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; border-top: 1px solid var(--line); padding-top: 12px; }
.row { display: grid; grid-template-columns: repeat(auto-fit, minmax(240px, 1fr)); gap: 12px; align-items: start; }
figure { margin: 0; display: grid; gap: 4px; }
figcaption { color: var(--muted); font-size: 0.8rem; }
table { border-collapse: collapse; } th, td { border: 1px solid var(--line); padding: 4px 8px; }
img { max-width: 100%; border: 1px solid var(--line); background: repeating-conic-gradient(var(--check) 0 25%, transparent 0 50%) 0 0 / 16px 16px; }
.frames { display: flex; flex-wrap: wrap; gap: 12px; align-items: end; } .frames > figure { max-width: 100%; grid-template-columns: minmax(0, 1fr); }
.frame { max-width: 100%; aspect-ratio: 1200 / 630; border: 1px solid var(--line); background: center / cover no-repeat; }
.discord { width: 400px; border-radius: 4px; } .imessage { width: 300px; border-radius: 18px; } .bluesky { width: 550px; aspect-ratio: 1.91; border-radius: 8px; }`;

/**
 * One story's or card's section, with its images while `budget` has room for them. A card's each go in once, as a
 * class (`id` and its place) that every frame it's shown in draws, so three frames cost one picture.
 */
const section = ({ title, note, images }: Story, budget: { left: number }, framed: boolean, id: number) => {
	const uris = images.map(({ file }) => `data:image/png;base64,${readFileSync(file).toString('base64')}`);
	const size = uris.reduce((sum, uri) => sum + uri.length, 0);
	const fits = size <= budget.left;

	if (fits) budget.left -= size;

	const frames = (label: string, index: number) =>
		`<style>.c${id}-${index} { background-image: url(${uris[index]}); }</style><div class="frames">${FRAMES.map(
			([frame, app]) =>
				`<figure><div class="frame ${frame} c${id}-${index}" role="img" aria-label="${escape(`${title}, ${label.toLowerCase()}, in ${app}`)}"></div><figcaption>${label} in ${app}</figcaption></figure>`
		).join('')}</div>`;

	const figures = !fits
		? `<p>Too big to show here with the rest; it's in the run's artifact.</p>`
		: framed
			? images.map(({ label }, index) => frames(label, index)).join('')
			: `<div class="row">${images
					.map(
						({ label }, index) =>
							`<figure><img src="${uris[index]}" alt="${escape(`${title}, ${label.toLowerCase()}`)}"><figcaption>${label}</figcaption></figure>`
					)
					.join('')}</div>`;

	return `<section><h2>${escape(title)}</h2><p>${escape(note)}</p>${figures}</section>`;
};

const document = (name: string, body: string) =>
	`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${name}</title><style>${STYLE}</style></head><body><main><h1>${name}</h1>${body}</main></body></html>\n`;

const purify = createDOMPurify(new JSDOM('').window);

/** The run summary's Markdown in `kind`'s artifact, as a sanitized page. */
const summary = (kind: Kind, dir: string, link: string, commit: string) => {
	const markdown = files(dir, kind)
		.filter(({ path }) => path.endsWith('.md'))
		.map(({ file }) => readFileSync(file, 'utf8'));

	if (markdown.length === 0) return undefined;

	const html = purify.sanitize(marked.parse(markdown.join('\n\n'), { async: false }));

	return document(kind.name, `<p>From ${link} on ${commit}.</p>${html}`);
};

/** The page for `kind` from the artifacts downloaded to `dir`, or undefined when they hold nothing for it. */
export const page = (kind: Kind, dir: string, run: Run, budget = BUDGET): string | undefined => {
	const link = `<a href="${escape(run.html_url)}">${kind.page === 'redraws' ? 'the redraw' : "CI's run"}</a>`;
	const commit = `<code>${escape(run.head_sha.slice(0, 9))}</code>`;

	if (kind.page === 'summary') return summary(kind, dir, link, commit);

	const found = (kind.page === 'screenshots' ? failures(dir, kind) : pairs(dir, kind)).toSorted((a, b) =>
		a.title.localeCompare(b.title)
	);

	if (found.length === 0) return undefined;

	const intro = {
		screenshots: `${plural(found.length, 'story', 'stories')} didn't match the saved screenshots in ${link} on ${commit}. If that's meant, draw them again with web-screenshots.yml and commit them with <code>pnpm -C apps/web screenshots:pull</code>.`,
		redraws: `${plural(found.length, 'story', 'stories')} drew differently from the branch's saved screenshots in ${link} on ${commit}. <code>pnpm -C apps/web screenshots:pull ${run.id}</code> commits them.`,
		previews: `${plural(found.length, 'share card', 'share cards')} drew differently at the head than at its base in ${link} on ${commit}, each as Discord, iMessage and Bluesky show a link's card. The rest are the same.`
	}[kind.page];

	const left = { left: budget };

	return document(
		kind.name,
		`<p>${intro}</p>${found.map((story, id) => section(story, left, kind.page === 'previews', id)).join('')}`
	);
};
