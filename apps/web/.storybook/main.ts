import type { StorybookConfig } from '@storybook/sveltekit';
import { captures } from './captures.ts';

const config: StorybookConfig = {
	stories: ['../src/**/*.mdx', '../src/**/*.stories.svelte'],
	addons: ['@storybook/addon-vitest', '@storybook/addon-a11y', '@storybook/addon-docs'],
	framework: '@storybook/sveltekit',
	// No usage reports: every story test run started a detached process to send them, in a process group of its own
	// that stopping the run's group doesn't reach (LOC-1706).
	core: { disableTelemetry: true },
	// Tags that only steer the tests, so they stay out of the sidebar's filter menu. `tui`: a terminal widget, screenshotted
	// as the terminal alone (vite.config.ts). `desktop-only`: not drawn again at a phone's width, on
	// every story that pins a wider one and elsewhere with why beside it.
	// `no-screenshot`: never compared with a saved screenshot (screens.setup.ts), with why beside it.
	tags: {
		tui: { hideFromFilterPanel: true },
		'desktop-only': { hideFromFilterPanel: true },
		'no-screenshot': { hideFromFilterPanel: true }
	},
	// Fixture files for stories, such as press kit photos and the tools' encoded captures.
	staticDirs: ['./static'],
	// The captures as committed files (captures.ts).
	viteFinal: (vite) => ({ ...vite, plugins: [...(vite.plugins ?? []), captures()] })
};

export default config;
