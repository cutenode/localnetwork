import { error } from '@sveltejs/kit';
import Bowser from 'bowser';
import { lookOf } from '#lib/components/tools/HotCues.svelte';
import { slimCapture } from '#lib/components/tools/sources.ts';
import { profileHref } from '#lib/format.ts';
import { pageMeta } from '#lib/server/meta.ts';
import { renderSections } from '#lib/server/tools/markdown.ts';
import { demoTrack, findTool, installShown, tools } from '#lib/tools/index.ts';
import type { VisitorOs } from '#lib/tools/types.ts';
import type { PageServerLoad } from './$types';

const SYSTEMS: readonly string[] = ['macos', 'linux', 'windows'] satisfies VisitorOs[];

const isVisitorOs = (name: string): name is VisitorOs => SYSTEMS.includes(name);

/** The system the visitor's browser says it runs on, which picks the install steps' first choice. */
function visitorOs(userAgent: string | null): VisitorOs | undefined {
	const name = userAgent ? Bowser.getParser(userAgent).getOSName(true) : '';

	return isVisitorOs(name) ? name : undefined;
}

export const load: PageServerLoad = ({ params, locals, request }) => {
	const tool = findTool(params.tool);

	if (!tool) error(404, "There's no tool by that name.");
	const { id, name, kind, tagline, summary, clip } = tool;

	return {
		tool: {
			id,
			name,
			kind,
			tagline,
			summary,
			...installShown(tool, (flag) => locals.flags[flag]),
			cues: tool.cues.map((cue) => ({ ...cue, capture: slimCapture(cue.capture) }))
		},
		os: visitorOs(request.headers.get('user-agent')),
		track: demoTrack,
		look: lookOf(id),
		others: tools
			.filter((other) => other.id !== id)
			.map((other) => ({ id: other.id, name: other.name, tagline: other.tagline })),
		sections: renderSections(tool, locals.viewer ? profileHref(locals.viewer) : undefined),
		guides: tool.docs.map(({ slug, title }) => ({ slug, title })),
		meta: pageMeta(locals.app.config.publicUrl, {
			title: name,
			description: `${name}: ${tagline}`,
			path: `/tools/${id}`,
			video: clip
		})
	};
};
