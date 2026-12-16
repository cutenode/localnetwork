/**
 * Runs in the Linux container `pnpm fixtures:captures` starts (scripts/capture-fixtures.ts), copied into an empty
 * folder with only Vite, enhanced-img and the imagetools and sharp it uses installed: loads each import in
 * `<out>/imports.json` as the app's dev server would and writes the pictures enhanced-img makes of them to
 * `<out>/pictures.json`, and the files they name to `<out>`, by imagetools id (`/@imagetools/<id>`).
 */
import { cp, readFile, writeFile } from 'node:fs/promises';
import { enhancedImages } from '@sveltejs/enhanced-img';
import type { Picture } from '@sveltejs/enhanced-img';
import { createServer } from 'vite';

const [out = '/out'] = process.argv.slice(2);

// SAFETY: scripts/capture-fixtures.ts writes it as a list of module ids.
const imports = JSON.parse(await readFile(`${out}/imports.json`, 'utf8')) as string[];

// enhanced-img's imagetools, which turns an `?enhanced` import into a picture. Its other plugin, for `<enhanced:img>`
// markup, needs Svelte's and isn't used here. Its types say it returns a promise, though it returns the list.
const server = await createServer({
	configFile: false,
	logLevel: 'warn',
	appType: 'custom',
	server: { middlewareMode: true, ws: false },
	plugins: (await enhancedImages()).filter(({ name }) => name === 'imagetools')
});

const pictures: Record<string, Picture> = {};

for (const id of imports) {
	// SAFETY: enhanced-img's imagetools answers an `?enhanced` import with a module whose default export is a picture.
	pictures[id] = ((await server.ssrLoadModule(id)) as { default: Picture }).default;
}

await server.close();

// imagetools keeps each file it encodes in its cache under the working folder, empty before this run.
await cp('node_modules/.cache/imagetools', out, { recursive: true });

await writeFile(`${out}/pictures.json`, JSON.stringify(pictures));
