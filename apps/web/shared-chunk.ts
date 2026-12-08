// Its own file so its test needn't load vite.config.ts, whose Storybook plugin, once set up in a test, leaves Vitest
// counting no assertions in it.

// Every page loads the shared file, so it leaves out what only some pages load: a module named `*.page-only.*`
// (FollowButton.page-only.svelte), the Tools pages' own components, and edit mode, which only people who can edit a
// page use. A new page-only module needs only its name.
export const SHARED = /[\\/]src[\\/]lib[\\/](?!components[\\/](?:tools|edit)[\\/]|.*\.page-only\.)/;
