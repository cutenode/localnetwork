import { IncomingMessage } from 'node:http';
import { Socket } from 'node:net';
import { getRequest } from '@sveltejs/kit/node';

/**
 * A form POST to `url` as adapter-node hands it on when the body is over BODY_SIZE_LIMIT (`limit` bytes here): its
 * body errors with a 413 once it's read.
 */
export function oversizedPost(url: string, limit = 1024): Request {
	const bytes = Buffer.alloc(limit + 1, 'a');
	const message = new IncomingMessage(new Socket());

	message.method = 'POST';
	message.url = url;
	message.httpVersionMajor = 1;
	message.headers = { 'content-type': 'application/x-www-form-urlencoded', 'content-length': String(bytes.length) };
	message.push(bytes);
	message.push(null);

	return getRequest({ request: message, base: 'https://localnetwork.test', bodySizeLimit: limit });
}
