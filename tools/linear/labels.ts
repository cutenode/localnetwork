// .github/labels.yml, read with Node's built-ins in the one layout it's written in (`- name:`, then
// `color:` and `description:`, each on its own line), since the workflow installs nothing.
import { readFileSync } from 'node:fs';

export interface Label {
	name: string;
	color: string;
	description: string;
	/** Whether it says what a change touches: a tool, an area, or work across the tools. */
	area: boolean;
}

/** The comment that starts the labels saying why an issue waits, after the last area label. */
const AFTER_AREAS = '# Why an issue is waiting';

const value = (line: string) =>
	line
		.slice(line.indexOf(':') + 1)
		.trim()
		.replace(/^"(.*)"$/, '$1');

export const readLabels = (text: string): Label[] => {
	const labels: Label[] = [];

	let area = true;

	for (const line of text.split('\n')) {
		if (line.startsWith(AFTER_AREAS)) area = false;

		if (line.startsWith('- name:')) labels.push({ name: value(line), color: '', description: '', area });

		const label = labels.at(-1);

		if (line.startsWith('  color:') && label) label.color = value(line);

		if (line.startsWith('  description:') && label) label.description = value(line);
	}

	return labels;
};

export const repoLabels = (): Label[] =>
	readLabels(readFileSync(new URL('../../.github/labels.yml', import.meta.url), 'utf8'));
