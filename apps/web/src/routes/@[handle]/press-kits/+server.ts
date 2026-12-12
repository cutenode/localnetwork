import { redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';

/** A DJ's press kits are a tab on their profile. */
export const GET: RequestHandler = ({ params }) => redirect(308, `/@${params.handle}?tab=press-kits`);
