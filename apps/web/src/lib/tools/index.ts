// The Local Network tools with a page on this site. A new tool is one file here, listed below.
// Server-only: the docs are bundled in, so only server code (loads, hooks) and Storybook import this.
import { trackSchema } from '#lib/mix/schema.ts';
import exported from './captures/locallibrary/demo-track.json' with { type: 'json' };
import { locallibrary } from './locallibrary.ts';
import { localtoolbox } from './localtoolbox.ts';
import type { FlagKey } from '#lib/flags/keys.generated.ts';
import type { Capture, InstallShown, Tool } from './types.ts';

export const tools: Tool[] = [locallibrary, localtoolbox];

export const findTool = (id: string): Tool | undefined => tools.find((tool) => tool.id === id);

/**
 * What a tool's page shows of installing it: the ready-made way only while its flag is on, ahead of building from
 * source, and the status that goes with it. The page's load and its stories both use it.
 */
export const installShown = ({ install, status }: Tool, isOn: (flag: FlagKey) => boolean): InstallShown => {
	const ready = install.ready && isOn(install.ready.flag) ? install.ready : undefined;

	return {
		install: { ready: ready && { note: ready.note, more: ready.more, steps: ready.steps }, source: install.source },
		status: ready?.status ?? status,
		release: ready?.release
	};
};

/**
 * The track each tool page's hot cues sit on: rekordbox's own analysis of its demo track, as
 * locallibrary exports it (`pnpm atstore` writes it with the captures). Only what the waveform draws.
 */
export const demoTrack = (({ durationSecs, overview, phrases }) => ({ durationSecs, overview, phrases }))(
	trackSchema.parse(exported)
);

/**
 * What /tools and the home page show of a tool. `status`, what installing it means today, is
 * there for a card that wants to say so.
 */
type ToolCard = Pick<Tool, 'id' | 'name' | 'kind' | 'tagline' | 'status'> & { lines: string[]; capture: Capture };

/** Each tool's card: its first three things, and the capture of the first. */
export const toolCards = () =>
	tools.map(({ id, name, kind, tagline, status, cues }): ToolCard => ({
		id,
		name,
		kind,
		tagline,
		status,
		lines: cues.slice(0, 3).map((cue) => cue.line),
		capture: cues[0].capture
	}));
