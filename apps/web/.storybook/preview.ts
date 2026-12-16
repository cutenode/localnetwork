import type { Preview } from '@storybook/sveltekit';
import { formAction } from '@storybook/sveltekit/forms.mock';
import { themes } from 'storybook/theming';
import { VIEWPORTS } from '../src/lib/testing/viewports.ts';
import './preview.css';

const preview: Preview = {
	parameters: {
		layout: 'padded',
		controls: { matchers: { color: /(background|color)$/i, date: /Date$/i } },
		docs: { theme: themes.dark },
		viewport: { options: VIEWPORTS },
		// Accessibility is part of done: a violation fails the story's test. axe's default run leaves out
		// WCAG 2.2's rules (target-size), so this names every level it checks, best practices included.
		a11y: {
			test: 'error',
			options: {
				runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'] }
			}
		}
	},
	// Nothing answers a story's submit, so a submitted form stays pending, as it would while the server works. A story
	// that needs an answer sets one in its own beforeEach.
	beforeEach() {
		formAction.mockImplementation(() => new Promise(() => {}));
	}
};

export default preview;
