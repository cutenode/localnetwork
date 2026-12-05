import { error } from '@sveltejs/kit';
import { lookOf } from '#lib/components/tools/HotCues.svelte';
import { slimCapture } from '#lib/components/tools/sources.ts';
import { profileHref } from '#lib/format.ts';
import { pageMeta } from '#lib/server/meta.ts';
import { renderSections } from '#lib/server/tools/markdown.ts';
import { demoTrack, findTool, installShown, tools } from '#lib/tools/index.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ params, locals }) => {
	const tool = findTool(params.tool);

	if (!tool) error(404, "There's no tool by that name.");
	const { id, name, kind, tagline, summary } = tool;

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
			path: `/tools/${id}`
		})
	};
};
