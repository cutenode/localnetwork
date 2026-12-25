/**
 * `pnpm og:gallery <out>`: draws every card in src/lib/server/og/gallery.ts to `<out>/<card>.png` through the server's
 * pipeline. web-ci.yml's link-previews job runs it at a pull request's head and at its base and keeps the cards that
 * changed. It loads the gallery through Vite, as the app's server would, so the cards' Svelte compiles the same way.
 */
import { createServer } from 'vite';

const [out] = process.argv.slice(2);

if (out === undefined) {
	console.error('usage: og-gallery.ts <out>');
	process.exit(1);
}

const server = await createServer({
	logLevel: 'warn',
	appType: 'custom',
	server: { middlewareMode: true, ws: false }
});

try {
	// SAFETY: gallery.ts exports drawGallery with this signature.
	const { drawGallery } = (await server.ssrLoadModule('/src/lib/server/og/gallery.ts')) as {
		drawGallery: (out: string) => Promise<string[]>;
	};

	for (const file of await drawGallery(out)) console.log(file);
} finally {
	await server.close();
}
