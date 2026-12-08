import { fileURLToPath } from 'node:url';
import type { StorybookConfig } from '@storybook/sveltekit';

const config: StorybookConfig = {
	stories: ['../src/**/*.mdx', '../src/**/*.stories.svelte'],
	addons: ['@storybook/addon-svelte-csf', '@storybook/addon-vitest', '@storybook/addon-a11y', '@storybook/addon-docs'],
	framework: '@storybook/sveltekit',
	// Fixture files for stories, such as press kit photos.
	staticDirs: ['./static'],
	// Our `$app/forms` (forms.ts) in place of Storybook's. Storybook aliases its own from a plugin's config hook, so ours
	// comes from one that runs after it.
	viteFinal: (vite) => ({
		...vite,
		plugins: [
			...(vite.plugins ?? []),
			{
				name: 'forms',
				config: () => ({ resolve: { alias: { '$app/forms': fileURLToPath(new URL('forms.ts', import.meta.url)) } } })
			}
		]
	})
};

export default config;
