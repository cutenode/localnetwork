import { readFileSync } from 'node:fs';
import { Agent } from '@atproto/api';
import type { JsonObject } from '@atproto/lex-json';
import type { LexiconDoc } from '@atproto/lexicon';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { capabilitiesFor, isRole, ROLES, SPACE_KINDS } from '#lib/capabilities.ts';
import { COLLECTION, NS, PERMISSIONS } from '#lib/nsid.ts';
import { ADDRESS } from '#lib/places.ts';
import { LEXICON_FILES } from '../../../../scripts/lib/lexicon-files.ts';
import { DEMO_DJ_SETS } from '../../../../scripts/seed-data.ts';
import {
	LEXICON_DOCS,
	permissionSetFor,
	publishLexicons,
	RecordValidationError,
	REFERENCED_DOCS,
	ROOT_AUTHORITY,
	schemaRecord,
	validateRecord
} from './lexicons.ts';
import { recordCid } from './repo-client.ts';

/** The network lexicons' manifest, which pins each one. */
const MANIFEST = new URL('../../../../../../lexicons/network.json', import.meta.url);

describe('the bundled lexicons', () => {
	// The scripts' loader reads lexicons/ from disk, so this also checks the two loaders agree.
	const files = LEXICON_FILES.map((file) => z.object({ id: z.string(), $type: z.string().optional() }).parse(file));
	const onDisk = files.map(({ id }) => id).toSorted();

	it("are ours from lexicons/computer/ and the other authorities' installed from the network, as pinned", () => {
		const ids = (docs: LexiconDoc[]) => docs.map((doc) => doc.id);
		const pinned = z.object({ lexicons: z.array(z.string()) }).parse(JSON.parse(readFileSync(MANIFEST, 'utf8')));

		expect([...ids(LEXICON_DOCS), ...ids(REFERENCED_DOCS)].toSorted()).toEqual(onDisk);
		expect(ids(LEXICON_DOCS).toSorted()).toEqual(onDisk.filter((id) => id.startsWith('computer.localnetwork.')));
		expect(ids(LEXICON_DOCS)).toContain('computer.localnetwork.locallibraryPublishing');
		expect(ids(REFERENCED_DOCS)).toEqual(pinned.lexicons);
		// Installed as their authorities' schema records, never the copies locallibrary still compiles in.
		expect(files.filter(({ id }) => !id.startsWith('computer.')).map(({ $type }) => $type)).toEqual(
			pinned.lexicons.map(() => 'com.atproto.lexicon.schema')
		);
	});
});

describe('LEXICON_DOCS', () => {
	it('keeps the refs as written, so published schemas match lexicons/', () => {
		const refs = JSON.stringify(LEXICON_DOCS).match(/"#[^"]*"|"lex:[^"]*"/g) ?? [];

		expect(refs.length).toBeGreaterThan(0);
		expect(refs.filter((ref) => ref.startsWith('"lex:'))).toEqual([]);
	});
});

describe('schemaRecord', () => {
	const root = 'did:plc:root';
	const authorities = (doc: LexiconDoc | JsonObject) => JSON.stringify(doc).match(/"authority":"[^"]*"/g) ?? [];

	it("publishes the permission set with the root's DID for every shared space, and no open authority", () => {
		const doc = LEXICON_DOCS.find((lexicon) => lexicon.id === PERMISSIONS)!;
		const record = schemaRecord(doc, root);

		expect(authorities(doc)).toContain(`"authority":"${ROOT_AUTHORITY}"`);
		expect(authorities(record).length).toBe(authorities(doc).length);
		expect(new Set(authorities(record))).toEqual(new Set([`"authority":"${root}"`]));
		expect(record).toEqual({
			$type: 'com.atproto.lexicon.schema',
			...doc,
			defs: { ...doc.defs, main: permissionSetFor(root) }
		});
	});

	it('publishes every other lexicon as written', () => {
		for (const doc of LEXICON_DOCS.filter((lexicon) => lexicon.id !== PERMISSIONS))
			expect(schemaRecord(doc, root)).toEqual({ $type: 'com.atproto.lexicon.schema', ...doc });
	});
});

describe('publishLexicons', () => {
	it("puts every lexicon in the agent's own repo under its NSID, with the agent as the root", async () => {
		const did = 'did:plc:root';
		const cid = await recordCid({});
		const puts: { repo: string; collection: string; rkey: string; record: unknown }[] = [];

		// A PDS that takes every putRecord.
		const agent = new Agent({
			did,
			fetchHandler: async (_url, init) => {
				puts.push(await new Response(init.body).json());

				return Response.json({ uri: `at://${did}/com.atproto.lexicon.schema/x`, cid });
			}
		});

		await publishLexicons(agent);

		expect(puts).toEqual(
			LEXICON_DOCS.map((doc) => ({
				repo: did,
				collection: 'com.atproto.lexicon.schema',
				rkey: doc.id,
				record: schemaRecord(doc, did)
			}))
		);
	});
});

describe('validateRecord', () => {
	const cid = 'bafkreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';

	const profile = (avatar: JsonObject) => ({
		basics: { name: 'Neon Tide', location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' }, avatar },
		performer: { genres: ['techno'] },
		createdAt: '2026-10-06T00:00:00.000Z',
		updatedAt: '2026-10-06T00:00:00.000Z'
	});

	it('accepts typed blob refs', () => {
		const avatar = { $type: 'blob', ref: { $link: cid }, mimeType: 'image/png', size: 100 };

		expect(validateRecord(COLLECTION.profile, profile(avatar)).basics.avatar).toEqual(avatar);
	});

	it('rejects legacy blob refs, which the app types never model', () => {
		expect(() => validateRecord(COLLECTION.profile, profile({ cid, mimeType: 'image/png' }))).toThrow(
			RecordValidationError
		);
	});

	describe('nesting', () => {
		const avatar = { $type: 'blob', ref: { $link: cid }, mimeType: 'image/png', size: 100 };

		// The record is the first level, so `arrays` nested arrays in a field make 1 + `arrays` levels.
		const nestedProfile = (arrays: number) => ({
			...profile(avatar),
			extra: JSON.parse(`${'['.repeat(arrays)}0${']'.repeat(arrays)}`)
		});

		it('accepts a record 32 levels deep', () => {
			expect(validateRecord(COLLECTION.profile, nestedProfile(31)).basics.name).toBe('Neon Tide');
		});

		it("rejects a record deeper than 32 levels, atproto's suggested limit", () => {
			expect(() => validateRecord(COLLECTION.profile, nestedProfile(32))).toThrow(
				new RecordValidationError(COLLECTION.profile, 'nested deeper than 32 levels')
			);
		});

		it('rejects a record too deep for the call stack as invalid, rather than overflowing it', () => {
			expect(() => validateRecord(COLLECTION.profile, nestedProfile(20_000))).toThrow(RecordValidationError);
		});

		it('accepts a record at any depth up to 32 levels', () => {
			fc.assert(
				fc.property(fc.nat({ max: 31 }), (arrays) => {
					expect(() => validateRecord(COLLECTION.profile, nestedProfile(arrays))).not.toThrow();
				})
			);
		});

		it('rejects a record at any depth past 32 levels', () => {
			// Well past the 3,700 or so levels where a recursive walk overflowed, without building huge arrays every run.
			fc.assert(
				fc.property(fc.integer({ min: 32, max: 20_000 }), (arrays) => {
					expect(() => validateRecord(COLLECTION.profile, nestedProfile(arrays))).toThrow(RecordValidationError);
				})
			);
		});
	});

	describe('profiles', () => {
		const at = '2026-10-30T00:00:00.000Z';
		const avatar = { $type: 'blob', ref: { $link: cid }, mimeType: 'image/webp', size: 100 };

		const profile = (sections: JsonObject) => ({
			basics: { name: 'Neon Tide' },
			...sections,
			createdAt: at,
			updatedAt: at
		});

		it('turns a section on with an empty object', () => {
			expect(validateRecord(COLLECTION.profile, profile({ performer: {} }))).toMatchObject({ performer: {} });
			expect(validateRecord(COLLECTION.profile, profile({ promoter: {} }))).toMatchObject({ promoter: {} });
			expect(validateRecord(COLLECTION.profile, profile({}))).not.toHaveProperty('performer');
		});

		it('holds every section filled in', () => {
			const record = profile({
				basics: {
					name: 'Neon Tide',
					avatar,
					bio: 'Warehouse techno.',
					pronouns: 'they/them',
					location: { $type: ADDRESS, locality: 'Berlin', country: 'DE' },
					links: [{ kind: 'soundcloud', url: 'https://soundcloud.com/neontide' }]
				},
				performer: {
					tagline: 'Four hours of rolling techno.',
					genres: ['techno'],
					formats: ['vinyl'],
					setTypes: ['closing'],
					setLength: { minMinutes: 60, maxMinutes: 240 },
					capacity: { min: 100, max: 800 },
					fees: [{ tier: 'emerging', currency: 'EUR', minAmount: 300 }],
					travel: { radiusKm: 500, international: true },
					mixes: [{ title: 'Boiler set', url: 'https://example.com/mix' }],
					highlights: ['Tresor'],
					lookingFor: 'Late slots.',
					activeSince: 2016
				},
				promoter: { cities: [{ $type: ADDRESS, locality: 'Leipzig', country: 'DE' }] }
			});

			expect(validateRecord(COLLECTION.profile, record)).toMatchObject({ $type: COLLECTION.profile });
		});

		it('needs basics with a short name', () => {
			expect(() => validateRecord(COLLECTION.profile, profile({ basics: {} }))).toThrow(RecordValidationError);
			expect(() => validateRecord(COLLECTION.profile, profile({ basics: { name: 'n'.repeat(65) } }))).toThrow(
				RecordValidationError
			);
			expect(() => validateRecord(COLLECTION.profile, { createdAt: at, updatedAt: at })).toThrow(RecordValidationError);
		});

		it('lists a DJ by their DID, and asks staff to', () => {
			const did = 'did:plc:neon';
			const request = 'at://did:plc:neon/computer.localnetwork.moderation.request/3mreq';

			expect(validateRecord(COLLECTION.listingProfile, { subject: did, request, createdAt: at })).toMatchObject({
				subject: did
			});
			expect(() => validateRecord(COLLECTION.listingProfile, { subject: 'neon', createdAt: at })).toThrow(
				RecordValidationError
			);
			expect(
				validateRecord(COLLECTION.request, {
					kind: 'list',
					listing: { subject: `at://${did}/${COLLECTION.profile}/self`, cid },
					createdAt: at
				})
			).toMatchObject({ kind: 'list' });
			expect(() => validateRecord(COLLECTION.request, { kind: 'list', listing: { cid }, createdAt: at })).toThrow(
				RecordValidationError
			);
		});
	});
});

describe('the role record', () => {
	const roles = SPACE_KINDS.flatMap((kind) =>
		Object.keys(ROLES[kind]).flatMap((role) => (isRole(kind, role) ? [{ kind, role }] : []))
	);

	// A group role's ID follows label value syntax and is at least 3 characters (org.atgrp.role).
	it.each(roles)(
		'keeps $kind $role under an ID a group host takes, with its starting capabilities',
		({ kind, role }) => {
			expect(role).toMatch(/^[a-z-]{3,}$/);
			expect(validateRecord(`${NS}.role`, { capabilities: capabilitiesFor(kind, role) })).toMatchObject({
				$type: `${NS}.role`
			});
		}
	);

	it('needs the capabilities, which are all a role record holds', () => {
		expect(() => validateRecord(`${NS}.role`, {})).toThrow('must have the property "capabilities"');
	});
});

describe('the theme record', () => {
	const at = '2026-12-18T12:00:00.000Z';
	const cid = 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm';
	const ref = { uri: `at://did:plc:neon/${COLLECTION.theme}/3mtheme`, cid };
	const required = { background: '#07080d', text: '#f5f7fb', accent: '#00e1ff', onAccent: '#0a0a0f' };
	const theme = { name: 'Night Shift', defaultScheme: 'dark', dark: required, createdAt: at };

	const without = (record: JsonObject, key: string) =>
		Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

	it('holds both palettes with every role, a display font, corners and where it was copied from', () => {
		const record = {
			name: 'Night Shift',
			description: 'Purple after midnight.',
			defaultScheme: 'dark',
			dark: {
				background: '#14061f',
				surface: '#1d0b2c',
				border: '#33204a',
				text: '#f5f7fb',
				textMuted: '#b9a8cc',
				accent: '#f0509a',
				onAccent: '#0a0a0f',
				accentSoft: '#3a1030',
				art: '#0c0313'
			},
			light: { background: '#fff4f8', text: '#1a0a14', accent: '#b0125b', onAccent: '#ffffff', art: '#f6e6ee' },
			displayFont: 'dela-gothic-one',
			corners: 'soft',
			basedOn: ref,
			createdAt: at,
			updatedAt: at
		};

		expect(validateRecord(COLLECTION.theme, record)).toEqual({ ...record, $type: COLLECTION.theme });
	});

	it('takes a single palette of only the four roles it needs', () => {
		expect(validateRecord(COLLECTION.theme, theme)).toEqual({ ...theme, $type: COLLECTION.theme });
		const { dark, ...rest } = theme;

		expect(validateRecord(COLLECTION.theme, { ...rest, defaultScheme: 'light', light: dark })).toMatchObject({
			light: required
		});
	});

	// Known values, not an enum: a font or corner style added later still validates in an older reader, which draws it in
	// the base fonts or corners.
	it("keeps a font, corners or scheme it doesn't know, for its reader to fall back from", () => {
		expect(
			validateRecord(COLLECTION.theme, { ...theme, displayFont: 'comic-neue', corners: 'wobbly', defaultScheme: 'dim' })
		).toMatchObject({ displayFont: 'comic-neue', corners: 'wobbly' });
	});

	it.each(['background', 'text', 'accent', 'onAccent'])('refuses a palette without %s', (role) => {
		expect(() => validateRecord(COLLECTION.theme, { ...theme, dark: without(required, role) })).toThrow(
			`dark must have the property "${role}"`
		);
	});

	it.each(['background', 'surface', 'border', 'text', 'textMuted', 'accent', 'onAccent', 'accentSoft', 'art'])(
		'refuses %s longer or shorter than #rrggbb, as with alpha or #rgb',
		(role) => {
			for (const notRrggbb of ['#07080dff', '#000'])
				expect(() => validateRecord(COLLECTION.theme, { ...theme, dark: { ...required, [role]: notRrggbb } })).toThrow(
					RecordValidationError
				);
		}
	);

	it.each(['name', 'defaultScheme', 'createdAt'])('refuses a theme without %s', (field) => {
		expect(() => validateRecord(COLLECTION.theme, without(theme, field))).toThrow(`must have the property "${field}"`);
	});

	it('keeps names and descriptions short', () => {
		expect(() => validateRecord(COLLECTION.theme, { ...theme, name: 'n'.repeat(65) })).toThrow(RecordValidationError);
		expect(() => validateRecord(COLLECTION.theme, { ...theme, description: 'd'.repeat(301) })).toThrow(
			RecordValidationError
		);
	});

	it('refuses a basedOn that only names the theme, without the version copied', () => {
		expect(() => validateRecord(COLLECTION.theme, { ...theme, basedOn: { uri: ref.uri } })).toThrow(
			'must have the property "cid"'
		);
	});

	describe('pages that point at one', () => {
		const profile = { basics: { name: 'Neon Tide' }, createdAt: at, updatedAt: at };
		const event = { name: 'Warehouse 7', audience: 'public', createdBy: 'did:plc:root', createdAt: at, updatedAt: at };

		const pages = [
			{ page: 'a profile', collection: COLLECTION.profile, record: profile },
			{ page: 'an event', collection: COLLECTION.event, record: event }
		];

		it.each(pages)('validates $page with and without a theme', ({ collection, record }) => {
			expect(validateRecord(collection, record)).not.toHaveProperty('theme');
			expect(validateRecord(collection, { ...record, theme: ref })).toMatchObject({ theme: ref });
		});

		it.each(pages)("refuses $page whose theme isn't a strongRef", ({ collection, record }) => {
			for (const notRef of [ref.uri, { uri: ref.uri }, { cid }, { uri: 'not a uri', cid }])
				expect(() => validateRecord(collection, { ...record, theme: notRef })).toThrow(RecordValidationError);
		});
	});
});

describe('REFERENCED_DOCS', () => {
	it("holds every other authority's lexicon ours refer to", () => {
		const ids = new Set<string>(REFERENCED_DOCS.map((doc) => doc.id));
		const refs = [...JSON.stringify(LEXICON_DOCS).matchAll(/"((?:com|community)\.[\w.]+?)(?:#\w+)?"/g)];

		expect(refs.length).toBeGreaterThan(0);
		expect(refs.flatMap(([, nsid]) => (ids.has(nsid) ? [] : [nsid]))).toEqual([]);
	});

	it("validates a group's memberships as Atmosphere groups defines them", () => {
		const membership = { roles: ['member'], createdAt: '2026-12-14T12:00:00.000Z' };

		expect(validateRecord('org.atgrp.membership', membership)).toMatchObject({ $type: 'org.atgrp.membership' });
		expect(() => validateRecord('org.atgrp.membership', { roles: ['member'] })).toThrow(
			'must have the property "createdAt"'
		);
	});

	it('validates the records that use them as their authorities define them', () => {
		const set = { ...DEMO_DJ_SETS[0], createdAt: '2026-10-17T12:00:00.000Z' };
		const noCountry = { $type: 'community.lexicon.location.address', locality: 'Berlin' };

		expect(set.location).toMatchObject({ $type: 'community.lexicon.location.address' });
		expect(validateRecord(COLLECTION.djSet, set)).toMatchObject({ $type: COLLECTION.djSet });
		expect(() => validateRecord(COLLECTION.djSet, { ...set, location: noCountry })).toThrow(
			'location must have the property "country"'
		);
	});
});
