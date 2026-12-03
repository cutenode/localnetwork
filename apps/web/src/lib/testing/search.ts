import { vi } from 'vitest';

/**
 * Stands in for one of this app's search endpoints, such as `/api/places` or `/api/actors`: answers each query in
 * `answers` as `{ [field]: [...] }` and finds nothing for any other. Returns the URLs asked for, in order. Undo it with
 * `vi.unstubAllGlobals()`.
 */
export function serveSearch<T>(field: string, answers: Record<string, T[]>) {
	const asked: string[] = [];

	vi.stubGlobal('fetch', async (url: string) => {
		asked.push(url);

		return Response.json({ [field]: answers[new URL(url, location.href).searchParams.get('q') ?? ''] ?? [] });
	});

	return asked;
}
