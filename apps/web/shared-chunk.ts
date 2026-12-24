// Its own file so its test needn't load vite.config.ts, whose Storybook plugin, once set up in a test, leaves Vitest
// counting no assertions in it.

// Every page loads the shared file, so it leaves out what only some pages load: a module named `*.page-only.*`
// (FollowButton.page-only.svelte), the Tools pages' own components, edit mode, which only people who can edit a
// page use, and the link-preview cards, which only the editors' card previews draw in a browser. A new page-only
// module needs only its name. The design system's modules (packages/ui) count as the site's own.
export const SHARED =
	/[\\/](?:src[\\/]lib|packages[\\/]ui[\\/]src)[\\/](?!components[\\/](?:tools|edit)[\\/]|og[\\/]|.*\.page-only\.)/;
