import { describe, expect, it } from 'internal.test';
import { isFetchable } from './fetchable';

describe('isFetchable', () => {
	it('should allow https to a named public host, on the default port or none', () => {
		// Arrange
		const urls = [
			'https://pds.example.com',
			'https://bsky.social/xrpc/com.atproto.repo.getRecord?repo=did',
			'https://PDS.Example.com:443/',
			'https://dj.example.org/.well-known/did.json'
		];

		// Act
		const allowed = urls.filter((url) => isFetchable(url));

		// Assert
		expect(allowed).toEqual(urls);
	});

	it('should refuse plain http, IP literals, local names, other ports and userinfo', () => {
		// Arrange
		const urls = [
			'http://pds.example.com',
			'ftp://pds.example.com',
			'https://10.0.0.1',
			'https://169.254.169.254/latest/meta-data',
			'https://127.1',
			'https://2130706433',
			'https://0x7f000001',
			'https://0177.0.0.1',
			'https://[::1]',
			'https://[fd00::1]:443',
			'https://localhost',
			'https://pds',
			'https://pds.local',
			'https://pds.localhost',
			'https://metadata.google.internal',
			'https://pds.test',
			'https://pds.invalid',
			'https://pds.example',
			'https://router.home.arpa',
			'https://nas.lan',
			'https://pds.example.com:8443',
			'https://pds.example.com:80',
			'https://pds.example.com.',
			'https://pds..example.com',
			'https://-pds.example.com',
			'https://user@pds.example.com',
			'https://pds.example.com@10.0.0.1',
			'https://pds.example.com\\@10.0.0.1',
			'https://pds.example.com%2f@10.0.0.1',
			'https://pds_1.example.com',
			'https://',
			'pds.example.com'
		];

		// Act
		const allowed = urls.filter((url) => isFetchable(url));

		// Assert
		expect(allowed).toEqual([]);
	});
});
